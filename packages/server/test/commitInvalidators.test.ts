import { describe, expect, it } from "vitest";
import { createInvalidatorList } from "../src/commitInvalidators.js";

describe("createInvalidatorList", () => {
  it("runs every hook in registration order and lists the names", () => {
    const calls: string[] = [];
    const list = createInvalidatorList();
    list.add("b", () => calls.push("b"));
    list.add("a", () => calls.push("a"));
    expect(list.names()).toEqual(["b", "a"]);
    expect(calls).toEqual([]);
    list.run();
    expect(calls).toEqual(["b", "a"]);
    list.run();
    expect(calls).toEqual(["b", "a", "b", "a"]);
  });

  it("runs the later hooks even when an earlier one throws, then rethrows the FIRST error", () => {
    const calls: string[] = [];
    const list = createInvalidatorList();
    list.add("one", () => { calls.push("one"); throw new Error("first"); });
    list.add("two", () => calls.push("two"));
    list.add("three", () => { calls.push("three"); throw new Error("third"); });
    list.add("four", () => calls.push("four"));
    expect(() => list.run()).toThrow("first");
    expect(calls).toEqual(["one", "two", "three", "four"]);
  });

  it("rethrows a thrown falsy value too", () => {
    const list = createInvalidatorList();
    list.add("zero", () => { throw 0; });
    list.add("later", () => { throw new Error("later"); });
    let caught: unknown = "none";
    try { list.run(); } catch (error) { caught = error; }
    expect(caught).toBe(0);
  });

  it("registering a name twice replaces the hook and keeps its position", () => {
    const calls: string[] = [];
    const list = createInvalidatorList();
    list.add("x", () => calls.push("old"));
    list.add("y", () => calls.push("y"));
    list.add("x", () => calls.push("new"));
    expect(list.names()).toEqual(["x", "y"]);
    list.run();
    expect(calls).toEqual(["new", "y"]);
  });

  it("an empty list runs without error", () => {
    expect(() => createInvalidatorList().run()).not.toThrow();
  });
});
