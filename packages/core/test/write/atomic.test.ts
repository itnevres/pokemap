import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync, renameSync, unlinkSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeFilesAtomically, planFingerprint, type AtomicEntry, type AtomicIo } from "../../src/write/atomic.js";

describe("writeFilesAtomically", () => {
  let dir: string;
  const realIo: AtomicIo = { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pokemap-atomic-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  const temps = () => readdirSync(dir).filter(name => name.includes(".pokemap-tmp-"));
  const entries = (): [AtomicEntry, AtomicEntry, AtomicEntry] => {
    const file = (name: string, before: Buffer | null): AtomicEntry => {
      const path = join(dir, name);
      if (before !== null) writeFileSync(path, before);
      return { path, before, after: Buffer.from(`new-${name}`) };
    };
    return [file("first", Buffer.from("old-first")), file("second", null), file("third", Buffer.from("old-third"))];
  };
  const unchanged = (files: AtomicEntry[]) => {
    for (const file of files) {
      if (file.before === null) expect(existsSync(file.path)).toBe(false);
      else expect(readFileSync(file.path)).toEqual(file.before);
    }
  };
  const message = (run: () => void): string => {
    try { run(); } catch (error) {
      expect(error).toBeInstanceOf(Error);
      return (error as Error).message;
    }
    throw new Error("Expected the writer to throw");
  };

  // Fail the chosen real call, optionally after creating a partial stage file.
  const failingIo = (method: "writeFileSync" | "renameSync", nth: number, partial = false) => {
    let calls = 0;
    const swapped: string[] = [];
    const io: AtomicIo = {
      ...realIo,
      writeFileSync(path, data, options) {
        if (method === "writeFileSync" && ++calls === nth) {
          if (partial) writeFileSync(path, data.subarray(0, Math.floor(data.length / 2)), options);
          throw new Error("injected write failure");
        }
        writeFileSync(path, data, options);
      },
      renameSync(from, to) {
        if (method === "renameSync" && ++calls === nth) throw new Error("injected rename failure");
        renameSync(from, to);
        swapped.push(to);
      },
    };
    return { io, swapped };
  };

  it("writes exact CRLF, binary and no-final-newline bytes, including an absent target", () => {
    const files = entries();
    files[0].after = Buffer.from("one\r\ntwo\r\n");
    files[1].after = Buffer.from([0, 255, 128, 13, 10]);
    files[2].after = Buffer.from("no final newline");
    writeFilesAtomically(files, dir);
    for (const file of files) expect(readFileSync(file.path)).toEqual(file.after);
    expect(temps()).toEqual([]);
  });

  it("does no IO for an empty list", () => {
    const unexpected = () => { throw new Error("unexpected IO"); };
    writeFilesAtomically([], dir, {
      existsSync: unexpected, readFileSync: unexpected, writeFileSync: unexpected,
      renameSync: unexpected, unlinkSync: unexpected,
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  for (const nth of [1, 2, 3]) {
    for (const partial of [false, true]) {
      it(`cleans up stage write ${nth} failure (partial=${partial}) without changing three targets`, () => {
        const files = entries();
        const { io, swapped } = failingIo("writeFileSync", nth, partial);
        const error = message(() => writeFilesAtomically(files, dir, io));
        expect(error).toContain("injected write failure");
        expect(error).toContain(files[nth - 1]!.path);
        expect(error).not.toContain("temp not removed:");
        unchanged(files);
        expect(swapped).toEqual([]);
        // Removing cleanup leaves earlier stage files, or the partial failed write, behind.
        expect(temps()).toEqual([]);
      });
    }
  }

  for (const nth of [1, 2, 3]) {
    it(`rolls back rename ${nth} failure, including deletion of an originally absent target`, () => {
      const files = entries();
      const { io, swapped } = failingIo("renameSync", nth);
      const rename = io.renameSync;
      let observedSwap = false;
      io.renameSync = (from, to) => {
        if (to === files[nth - 1]!.path && nth > 1) {
          for (const file of files.slice(0, nth - 1)) {
            expect(readFileSync(file.path)).toEqual(file.after);
          }
          observedSwap = true;
        }
        rename(from, to);
      };
      const error = message(() => writeFilesAtomically(files, dir, io));
      expect(error).toContain("injected rename failure");
      expect(error).toContain(files[nth - 1]!.path);
      expect(swapped).toEqual(files.slice(0, nth - 1).map(file => file.path));
      expect(observedSwap).toBe(nth > 1);
      if (nth > 1) {
        expect(error.indexOf("restored:")).toBeGreaterThan(error.indexOf("injected rename failure"));
        for (const file of files.slice(0, nth - 1)) expect(error).toContain(file.path);
      }
      // Removing rollback leaves the first file changed (and the second newly created at nth=3).
      unchanged(files);
      expect(temps()).toEqual([]);
    });
  }

  for (const change of ["bytes", "created", "deleted"] as const) {
    it(`refuses a target ${change} change on disk before any rename`, () => {
      const files = entries();
      const changed = files[change === "created" ? 1 : 2];
      if (change === "deleted") unlinkSync(changed.path);
      else writeFileSync(changed.path, Buffer.from("outside edit"));
      const { io, swapped } = failingIo("renameSync", 99);
      expect(() => writeFilesAtomically(files, dir, io)).toThrow(
        `${changed.path} changed on disk since the save was previewed; reopen Save to review`,
      );
      expect(swapped).toEqual([]);
      expect(readFileSync(files[0].path)).toEqual(files[0].before);
      if (change === "deleted") expect(existsSync(changed.path)).toBe(false);
      else expect(readFileSync(changed.path)).toEqual(Buffer.from("outside edit"));
      expect(temps()).toEqual([]);
    });
  }

  for (const method of ["existsSync", "readFileSync"] as const) {
    it(`cleans staged temps and locates a check-step ${method} failure`, () => {
      const files = entries();
      const { io, swapped } = failingIo("renameSync", 99);
      io[method] = () => { throw new Error("check IO failure"); };
      const error = message(() => writeFilesAtomically(files, dir, io));
      expect(error).toContain("check IO failure");
      expect(error).toContain(files[0].path);
      unchanged(files);
      expect(swapped).toEqual([]);
      expect(temps()).toEqual([]);
    });
  }

  it("uses exclusive wx creation and retries a collision without owning the foreign file", () => {
    const files = entries();
    let foreign = "";
    let attempts = 0;
    const { io } = failingIo("renameSync", 1);
    io.writeFileSync = (path, data, options) => {
      expect(options?.flag).toBe("wx");
      expect(path).toMatch(/\.pokemap-tmp-\d+-[0-9a-f]+$/);
      if (++attempts === 1) {
        foreign = path;
        writeFileSync(foreign, Buffer.from("foreign"));
      } else expect(path).not.toBe(foreign);
      // The first call really throws EEXIST from the exclusive filesystem create.
      writeFileSync(path, data, options);
    };
    expect(() => writeFilesAtomically(files, dir, io)).toThrow("injected rename failure");
    expect(attempts).toBe(4);
    unchanged(files);
    expect(readFileSync(foreign)).toEqual(Buffer.from("foreign"));
    expect(temps()).toEqual([foreign.slice(dir.length + 1)]);
  });

  it("leaves an unrelated pre-existing foreign temp untouched during cleanup", () => {
    const files = entries();
    const foreign = join(dir, "first.pokemap-tmp-9999-abcdef");
    writeFileSync(foreign, Buffer.from("foreign"));
    const { io } = failingIo("writeFileSync", 3, true);
    expect(() => writeFilesAtomically(files, dir, io)).toThrow("injected write failure");
    unchanged(files);
    expect(readFileSync(foreign)).toEqual(Buffer.from("foreign"));
    expect(temps()).toEqual(["first.pokemap-tmp-9999-abcdef"]);
  });

  it("reports successful restores, failed restores and leftover temps after the original cause, and continues cleanup", () => {
    const files = entries();
    const { io } = failingIo("renameSync", 3);
    const leftover: string[] = [];
    io.writeFileSync = (path, data, options) => {
      if (path === files[0].path) throw new Error("restore failure");
      writeFileSync(path, data, options);
    };
    io.unlinkSync = path => {
      if (path.includes(".pokemap-tmp-")) {
        leftover.push(path);
        throw new Error("cleanup failure");
      }
      unlinkSync(path);
    };
    const error = message(() => writeFilesAtomically(files, dir, io));
    const restored = `restored: ${files[1].path}`;
    const notRestored = `not restored: ${files[0].path} (restore it from version control or your editor's copy)`;
    expect(error).toContain(restored);
    expect(error).toContain(notRestored);
    expect(error).not.toContain(`; restored: ${files[0].path}`);
    expect(error).toContain(`temp not removed: ${leftover[0]} (delete it)`);
    expect(error.indexOf(restored)).toBeGreaterThan(error.indexOf("injected rename failure"));
    expect(error.indexOf(notRestored)).toBeGreaterThan(error.indexOf(restored));
    expect(error.indexOf("temp not removed:")).toBeGreaterThan(error.indexOf(notRestored));
    expect(readFileSync(files[0].path)).toEqual(files[0].after);
    expect(existsSync(files[1].path)).toBe(false);
    expect(readFileSync(files[2].path)).toEqual(files[2].before);
    expect(leftover).toHaveLength(1);
    expect(temps()).toHaveLength(1);
  });

  it("reports a failed rollback deletion and still restores the next swapped target", () => {
    const original = entries();
    const files: [AtomicEntry, AtomicEntry, AtomicEntry] = [original[1], original[2], original[0]];
    const { io } = failingIo("renameSync", 3);
    io.unlinkSync = path => {
      if (path === files[0].path) throw new Error("delete restore failure");
      unlinkSync(path);
    };
    const error = message(() => writeFilesAtomically(files, dir, io));
    expect(error).toContain(`not restored: ${files[0].path} (restore it from version control or your editor's copy)`);
    expect(error).toContain(`restored: ${files[1].path}`);
    expect(readFileSync(files[0].path)).toEqual(files[0].after);
    expect(readFileSync(files[1].path)).toEqual(files[1].before);
    expect(temps()).toEqual([]);
  });

  it("continues removing later temps after an unlink failure and never unlinks a failed rename target", () => {
    const files = entries();
    const { io } = failingIo("renameSync", 1);
    const unlinks: string[] = [];
    io.unlinkSync = path => {
      unlinks.push(path);
      if (unlinks.length === 1) throw new Error("cleanup failure");
      unlinkSync(path);
    };
    const error = message(() => writeFilesAtomically(files, dir, io));
    expect(unlinks).toHaveLength(3);
    expect(unlinks.every(path => path.includes(".pokemap-tmp-"))).toBe(true);
    expect(error).toContain(`temp not removed: ${unlinks[0]} (delete it)`);
    expect(error.indexOf("temp not removed:")).toBeGreaterThan(error.indexOf("injected rename failure"));
    expect(temps()).toHaveLength(1);
    unchanged(files);
  });

  describe("root containment (S2)", () => {
    const outsideDir = () => { const d = mkdtempSync(join(tmpdir(), "pokemap-atomic-out-")); return d; };

    it("throws before any write when one entry is outside the root; every file is byte-identical", () => {
      const out = outsideDir();
      try {
        const files = entries();
        const stray: AtomicEntry = { path: join(out, "stray.bin"), before: null, after: Buffer.from("x") };
        const error = message(() => writeFilesAtomically([...files, stray], dir));
        expect(error).toContain("outside the project");
        expect(error).toContain(stray.path);
        unchanged(files);
        expect(existsSync(stray.path)).toBe(false);
        expect(temps()).toEqual([]);
        expect(readdirSync(out)).toEqual([]);
      } finally { rmSync(out, { recursive: true, force: true }); }
    });

    it("refuses a ../ climb out of the root, an entry that is the root itself, and a sibling that shares the root as a name prefix", () => {
      const files = entries();
      for (const path of [join(dir, "..", "pokemap-escape.bin"), dir, `${dir}-evil/x.bin`]) {
        const error = message(() => writeFilesAtomically([...files, { path, before: null, after: Buffer.from("x") }], dir));
        expect(error, path).toContain("outside the project");
        unchanged(files);
      }
    });

    it("accepts files in nested directories under the root", () => {
      mkdirSync(join(dir, "a", "b"), { recursive: true });
      const nested: AtomicEntry = { path: join(dir, "a", "b", "c.bin"), before: null, after: Buffer.from("nested") };
      writeFilesAtomically([nested], dir);
      expect(readFileSync(nested.path)).toEqual(nested.after);
    });

    // An io that throws on any call pins "before any IO": a guard moved into the staging loop would reach the io first.
    const noIo = () => {
      const unexpected = () => { throw new Error("unexpected IO"); };
      return { existsSync: unexpected, readFileSync: unexpected, writeFileSync: unexpected, renameSync: unexpected, unlinkSync: unexpected } as AtomicIo;
    };
    const refuses = (path: string) => {
      const entry: AtomicEntry = { path, before: null, after: Buffer.from("x") };
      expect(() => writeFilesAtomically([entry], dir, noIo())).toThrow(/outside the project/);
    };

    it("refuses before any IO: the root's parent directory", () => { refuses(dirname(dir)); });
    it("refuses before any IO: a climb out of the root", () => { refuses(join(dir, "..", "stray.bin")); });
    it.runIf(process.platform === "win32")("refuses before any IO: a path on another drive", () => {
      const other = dir[0]!.toUpperCase() === "Z" ? "Y" : "Z";
      refuses(`${other}:\\stray.bin`);
      refuses("\\\\host\\share\\stray.bin");
    });
  });

  describe("writeFilesAtomically folder creation", () => {
    // Recursively lists stage files so leftovers inside created folders are caught too.
    const tempsUnder = (root: string): string[] => {
      const found: string[] = [];
      const walk = (path: string) => {
        for (const item of readdirSync(path, { withFileTypes: true })) {
          const full = join(path, item.name);
          if (item.name.includes(".pokemap-tmp-")) found.push(full);
          if (item.isDirectory()) walk(full);
        }
      };
      walk(root);
      return found;
    };
    // Real fs for every method; the optional folder members are supplied explicitly.
    const withFolders = (overrides: Partial<AtomicIo>): AtomicIo => ({ ...realIo, mkdirSync, rmdirSync, ...overrides });

    it("creates a new file two levels down together with its folders", () => {
      const file: AtomicEntry = { path: join(dir, "a", "b", "new.txt"), before: null, after: Buffer.from("deep") };
      writeFilesAtomically([file], dir);
      expect(readFileSync(file.path)).toEqual(file.after);
      expect(readdirSync(join(dir, "a", "b"))).toEqual(["new.txt"]);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("removes every folder it created when a later rename fails", () => {
      let renames = 0;
      const io = withFolders({
        renameSync(from, to) {
          if (++renames === 2) throw new Error("injected rename failure");
          renameSync(from, to);
        },
      });
      const files: AtomicEntry[] = [
        { path: join(dir, "a", "b", "one"), before: null, after: Buffer.from("one") },
        { path: join(dir, "a", "c", "two"), before: null, after: Buffer.from("two") },
      ];
      const error = message(() => writeFilesAtomically(files, dir, io));
      expect(error).toContain("injected rename failure");
      expect(existsSync(files[0]!.path)).toBe(false);
      expect(existsSync(files[1]!.path)).toBe(false);
      expect(existsSync(join(dir, "a"))).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("keeps a pre-existing folder and its files when rollback runs", () => {
      mkdirSync(join(dir, "a"));
      writeFileSync(join(dir, "a", "keep.txt"), Buffer.from("keep"));
      const file: AtomicEntry = { path: join(dir, "a", "b", "new.txt"), before: null, after: Buffer.from("new") };
      const io = withFolders({ renameSync() { throw new Error("injected rename failure"); } });
      const error = message(() => writeFilesAtomically([file], dir, io));
      expect(error).toContain("injected rename failure");
      expect(existsSync(join(dir, "a"))).toBe(true);
      expect(readFileSync(join(dir, "a", "keep.txt"))).toEqual(Buffer.from("keep"));
      expect(existsSync(join(dir, "a", "b"))).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("keeps a created folder that gained a foreign file, names it in the error, and rolls back the rest", () => {
      const kept = join(dir, "a", "b");
      const foreign = join(kept, "foreign.txt");
      let renames = 0;
      const io = withFolders({
        renameSync(from, to) {
          if (++renames === 2) {
            writeFileSync(foreign, Buffer.from("foreign"));
            throw new Error("injected rename failure");
          }
          renameSync(from, to);
        },
      });
      const files: AtomicEntry[] = [
        { path: join(dir, "a", "b", "one"), before: null, after: Buffer.from("one") },
        { path: join(dir, "c", "two"), before: null, after: Buffer.from("two") },
      ];
      const error = message(() => writeFilesAtomically(files, dir, io));
      expect(error).toContain("injected rename failure");
      expect(error).toContain(kept);
      expect(error).toContain(`folder not removed: ${kept}`);
      expect(readFileSync(foreign)).toEqual(Buffer.from("foreign"));
      expect(existsSync(files[0]!.path)).toBe(false);
      expect(existsSync(join(dir, "c"))).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("rolls back folders already created when a later mkdir fails", () => {
      let mkdirs = 0;
      const io = withFolders({
        mkdirSync(path) {
          if (++mkdirs === 2) throw new Error("injected mkdir failure");
          mkdirSync(path);
        },
      });
      const file: AtomicEntry = { path: join(dir, "a", "b", "new.txt"), before: null, after: Buffer.from("x") };
      const error = message(() => writeFilesAtomically([file], dir, io));
      expect(error).toContain("injected mkdir failure");
      expect(existsSync(join(dir, "a"))).toBe(false);
      expect(existsSync(file.path)).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("creates no folder and does no IO when any entry is outside the root", () => {
      const calls: string[] = [];
      const io = withFolders({
        existsSync(path) { calls.push(`existsSync ${path}`); return existsSync(path); },
        writeFileSync(path, data, options) { calls.push(`writeFileSync ${path}`); writeFileSync(path, data, options); },
        mkdirSync(path) { calls.push(`mkdirSync ${path}`); mkdirSync(path); },
      });
      const files: AtomicEntry[] = [
        { path: join(dir, "x", "y", "f"), before: null, after: Buffer.from("in") },
        { path: join(dir, "..", "pokemap-outside-xyz", "g"), before: null, after: Buffer.from("out") },
      ];
      const error = message(() => writeFilesAtomically(files, dir, io));
      expect(error).toContain("outside the project");
      expect(calls).toEqual([]);
      expect(existsSync(join(dir, "x"))).toBe(false);
    });

    it("keeps planFingerprint as length-framed, ordered path and before/after bytes", () => {
      const plan: AtomicEntry[] = [
        { path: join(dir, "f1"), before: null, after: Buffer.from("created") },
        { path: join(dir, "a", "f2"), before: Buffer.from("old"), after: Buffer.from("new bytes") },
      ];
      const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
      const hash = createHash("sha256");
      const framed = (bytes: Buffer) => { hash.update(u64(bytes.length)); hash.update(bytes); };
      for (const entry of plan) {
        framed(Buffer.from(entry.path, "utf8"));
        if (entry.before === null) hash.update(Buffer.from([0]));
        else { hash.update(Buffer.from([1])); framed(entry.before); }
        framed(entry.after);
      }
      expect(planFingerprint(plan)).toBe(hash.digest("hex"));
    });

    it("does not re-create existing parent folders and still writes into them", () => {
      mkdirSync(join(dir, "sub"));
      let mkdirs = 0;
      const io = withFolders({
        mkdirSync(path) { mkdirs++; mkdirSync(path); },
      });
      const files: AtomicEntry[] = [
        { path: join(dir, "top.txt"), before: null, after: Buffer.from("top") },
        { path: join(dir, "sub", "in.txt"), before: null, after: Buffer.from("inside") },
      ];
      writeFilesAtomically(files, dir, io);
      expect(mkdirs).toBe(0);
      for (const file of files) expect(readFileSync(file.path)).toEqual(file.after);
      expect(tempsUnder(dir)).toEqual([]);
    });

    it("throws when a path component is a file, and leaves that file's bytes alone", () => {
      writeFileSync(join(dir, "a"), Buffer.from("original-a"));
      const file: AtomicEntry = { path: join(dir, "a", "b", "new.txt"), before: null, after: Buffer.from("x") };
      expect(() => writeFilesAtomically([file], dir)).toThrow();
      expect(readFileSync(join(dir, "a"))).toEqual(Buffer.from("original-a"));
      expect(tempsUnder(dir)).toEqual([]);
    });
    it("tolerates a folder another process created first and never removes it on rollback", () => {
      const raced = join(dir, "a");
      const racing = withFolders({
        mkdirSync(path) {
          if (path === raced) {
            mkdirSync(path);
            throw Object.assign(new Error("exists"), { code: "EEXIST" });
          }
          mkdirSync(path);
        },
      });
      const ok: AtomicEntry = { path: join(dir, "a", "b", "ok.txt"), before: null, after: Buffer.from("ok") };
      writeFilesAtomically([ok], dir, racing);
      expect(readFileSync(ok.path)).toEqual(ok.after);

      rmSync(raced, { recursive: true });
      const failing = withFolders({
        mkdirSync: racing.mkdirSync,
        renameSync() { throw new Error("injected rename failure"); },
      });
      const next: AtomicEntry = { path: join(dir, "a", "b", "next.txt"), before: null, after: Buffer.from("n") };
      expect(message(() => writeFilesAtomically([next], dir, failing))).toContain("injected rename failure");
      expect(existsSync(raced)).toBe(true);
      expect(existsSync(join(dir, "a", "b"))).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });
    it("never creates the root folder itself", () => {
      const root = join(dir, "missing-root");
      const file: AtomicEntry = { path: join(root, "sub", "f.txt"), before: null, after: Buffer.from("x") };
      expect(() => writeFilesAtomically([file], root)).toThrow();
      expect(existsSync(root)).toBe(false);
      expect(tempsUnder(dir)).toEqual([]);
    });
  });
});
