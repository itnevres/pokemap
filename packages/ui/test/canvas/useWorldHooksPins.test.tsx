import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FAILED_ENCOUNTERS, useWorldEncounters } from "../../src/canvas/useWorldEncounters.js";
import { useLensOverlays } from "../../src/canvas/useLensOverlays.js";
import { themedLevelColorMap } from "../../src/canvas/worldColours.js";
import type { EncounterEntry } from "../../src/canvas/worldSurfaceAdapter.js";

const entry = (methodTint: string | null): EncounterEntry => ({ summaries: [], methodTint });
// Hoisted so the encounter version is the only input that changes between renders.
const NO_LEVELS: readonly { mapName?: string | null; averageLevel: number }[] = [];

describe("useWorldEncounters pins", () => {
  it("fetches a map at most once: a new visible array with the same map does not refetch (resolved)", async () => {
    const fetchEncounters = vi.fn(() => Promise.resolve(entry("#112233")));
    const adapter = { fetchEncounters };
    const { result, rerender } = renderHook(({ visible }) => useWorldEncounters(visible, adapter), {
      initialProps: { visible: [{ map: "A" }] },
    });
    await waitFor(() => expect(result.current.encounterVersion).toBe(1));
    expect(result.current.encounterCache.get("A")?.methodTint).toBe("#112233");
    rerender({ visible: [{ map: "A" }] });
    expect(fetchEncounters).toHaveBeenCalledTimes(1);
  });

  it("does not refetch a map whose first fetch is still pending", () => {
    const fetchEncounters = vi.fn(() => new Promise<EncounterEntry>(() => {}));
    const adapter = { fetchEncounters };
    const { result, rerender } = renderHook(({ visible }) => useWorldEncounters(visible, adapter), {
      initialProps: { visible: [{ map: "A" }] },
    });
    expect(result.current.encounterCache.get("A")).toBeNull();
    rerender({ visible: [{ map: "A" }] });
    rerender({ visible: [{ map: "A" }, { map: "B" }] });
    expect(fetchEncounters).toHaveBeenCalledTimes(2);
    expect(fetchEncounters.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(["A", "B"]);
  });

  it("a rejected fetch is cached as exactly FAILED_ENCOUNTERS, counted, and bumps the version", async () => {
    const fetchEncounters = vi.fn(() => Promise.reject(new Error("boom")));
    const adapter = { fetchEncounters };
    const { result, rerender } = renderHook(({ visible }) => useWorldEncounters(visible, adapter), {
      initialProps: { visible: [{ map: "A" }] },
    });
    expect(result.current.encounterVersion).toBe(0);
    await waitFor(() => expect(result.current.failedCount).toBe(1));
    expect(result.current.encounterCache.get("A")).toBe(FAILED_ENCOUNTERS);
    expect(FAILED_ENCOUNTERS).toEqual({ summaries: [], methodTint: null });
    expect(result.current.encounterVersion).toBe(1);
    // the failure is final: no retry loop
    rerender({ visible: [{ map: "A" }] });
    expect(fetchEncounters).toHaveBeenCalledTimes(1);
  });

  it("does not re-run the effect when only the component re-renders with the same visible and adapter", async () => {
    let iterations = 0;
    const visible = [{ map: "A" }];
    const original = visible[Symbol.iterator].bind(visible);
    Object.defineProperty(visible, Symbol.iterator, {
      value: () => {
        iterations++;
        return original();
      },
    });
    const adapter = { fetchEncounters: vi.fn(() => Promise.resolve(entry(null))) };
    const { result, rerender } = renderHook(() => useWorldEncounters(visible, adapter));
    await waitFor(() => expect(result.current.encounterVersion).toBe(1));
    rerender();
    rerender();
    expect(iterations).toBe(1);
  });
});

describe("useLensOverlays pins", () => {
  const rectA = { x: 1, y: 2, width: 3, height: 4 };
  const rectB = { x: 10, y: 20, width: 30, height: 40 };
  const visible = [{ map: "A" }, { map: "B" }];
  const rectByMap = new Map([["A", rectA], ["B", rectB]]);
  const emptyMapNames = new Set<string>();

  it("level-curve lens colours each map from themedLevelColorMap(levelByMap)", () => {
    const levelByMap = [
      { mapName: "A", averageLevel: 5 },
      { mapName: "B", averageLevel: 50 },
    ];
    const expected = themedLevelColorMap(levelByMap);
    expect(expected.get("A")).toBeTruthy();
    expect(expected.get("B")).toBeTruthy();
    expect(expected.get("A")).not.toBe(expected.get("B"));
    const { result } = renderHook(() =>
      useLensOverlays({ lens: "level-curve", visible, rectByMap, levelByMap, emptyMapNames, encounterCache: new Map(), encounterVersion: 0 }),
    );
    expect(result.current.lensEntries).toEqual([
      { map: "A", rect: rectA, color: expected.get("A") },
      { map: "B", rect: rectB, color: expected.get("B") },
    ]);
  });

  it("level-curve lens emits nothing for maps without a level entry", () => {
    const levelByMap = [{ mapName: "A", averageLevel: 5 }];
    const { result } = renderHook(() =>
      useLensOverlays({ lens: "level-curve", visible, rectByMap, levelByMap, emptyMapNames, encounterCache: new Map(), encounterVersion: 0 }),
    );
    expect(result.current.lensEntries.map((e) => e.map)).toEqual(["A"]);
  });

  it("method lens uses the cached methodTint per map and skips maps with no tint", () => {
    const encounterCache = new Map<string, EncounterEntry | null>([
      ["A", entry("#abcdef")],
      ["B", entry(null)],
    ]);
    const { result, rerender } = renderHook(
      ({ version }) =>
        useLensOverlays({ lens: "method", visible, rectByMap, levelByMap: NO_LEVELS, emptyMapNames, encounterCache, encounterVersion: version }),
      { initialProps: { version: 0 } },
    );
    expect(result.current.lensEntries).toEqual([{ map: "A", rect: rectA, color: "#abcdef" }]);
    act(() => {
      encounterCache.set("B", entry("#fedcba"));
    });
    rerender({ version: 1 });
    expect(result.current.lensEntries).toEqual([
      { map: "A", rect: rectA, color: "#abcdef" },
      { map: "B", rect: rectB, color: "#fedcba" },
    ]);
  });

  it("method lens skips a map still loading (null entry) or absent from the cache", () => {
    const encounterCache = new Map<string, EncounterEntry | null>([["A", null]]);
    const { result } = renderHook(() =>
      useLensOverlays({ lens: "method", visible, rectByMap, levelByMap: NO_LEVELS, emptyMapNames, encounterCache, encounterVersion: 0 }),
    );
    expect(result.current.lensEntries).toEqual([]);
  });
});
