import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SaveDialog } from "../src/components/SaveDialog.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// No @testing-library/jest-dom in this repo -- confirmed by CollisionPalette
// .test.tsx's own comment on this, and by every other test file under
// packages/ui/test. toBeInTheDocument/toHaveAttribute/etc are not real
// matchers here; this file reads DOM presence/attributes directly, matching
// the established convention (e.g. `.getAttribute("aria-pressed")`,
// `document.body.contains(el)` / plain truthy queries).

describe("SaveDialog", () => {
  it("fetches the plan on open and lists each pending change's summary", async () => {
    const plan = { changes: [
      { path: "data/layouts/layouts.json", kind: "binary", summary: "layouts.bin -- 3 blocks changed" },
      { path: "data/maps/PalletTown/map.json", kind: "json", summary: "PalletTown.json -- 1 field edit" },
    ], refusals: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(plan) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("layouts.bin -- 3 blocks changed")).toBeTruthy());
    expect(screen.getByText("PalletTown.json -- 1 field edit")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("shows a 'no changes' empty state when the plan carries no pending changes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/no changes/i)).toBeTruthy());
    vi.unstubAllGlobals();
  });

  it.each([{ changes: [] }, { changes: [{ path: "a", kind: "json", summary: "a changed" }] }])("shows plan refusals and disables Save Changes (changes %j)", async ({ changes }) => {
    const refusal = { code: "JSON_EDIT_FAILED", subject: "PalletTown", message: "index 7 is not present", fix: "Undo the move and retry." };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes, refusals: [refusal] }) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(refusal.message)).toBeTruthy());
    expect(screen.getByText(refusal.fix)).toBeTruthy();
    expect(screen.queryByText("No changes to save.")).toBeNull();
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
    vi.unstubAllGlobals();
  });

  it("clicking Save Changes POSTs to /commit and calls onCommitted when the response carries no refusals", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={onCommitted} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onCommitted).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/edit/PalletTown/commit", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json" } }));
    vi.unstubAllGlobals();
  });

  it("a commit rejected with 400 (refusals present) shows each refusal's fix text and does NOT call onCommitted", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [] }) })
      .mockResolvedValueOnce({ ok: false, status: 400, json: () => Promise.resolve({ changes: [], refusals: [{ code: "STALE_MAP_JSON", message: "map.json changed on disk since edit session opened", fix: "Reload the map and redo your edits", subject: "PalletTown" }] }) });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={onCommitted} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.getByText("Reload the map and redo your edits")).toBeTruthy());
    expect(onCommitted).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // Renamed from "Discard": clicking this only closes the dialog client-
  // side -- no route in this app explicitly discards a dirty server-side
  // session, so "Discard" overclaimed what the button actually does (code
  // review, Minor). "Cancel" is honest about current behaviour; a real
  // discard/close-session endpoint is flagged as a follow-up.
  it("clicking Cancel calls onCancel without ever calling fetch commit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) }));
    const onCancel = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("the Save Changes button is disabled while there is nothing to save", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/no changes/i)).toBeTruthy());
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
    vi.unstubAllGlobals();
  });

  it("shows linked sign notices and refresh re-plans before save", async () => {
    const plan = { changes: [], refusals: [], signNotices: [{ scriptLabel: "Route29Sign1", message: "Route29Sign1 was edited outside PokeMap and was not refreshed." }] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(plan) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [{ path: "maps/Route29.asm", kind: "text", summary: "Route29 sign refreshed" }], refusals: [], signNotices: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<SaveDialog mapName="Route29" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/was edited outside PokeMap/)).toBeTruthy());
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Refresh Route29Sign1" }));
    await waitFor(() => expect(screen.getByText("Route29 sign refreshed")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith("/api/edit/Route29/sign/resolve", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scriptLabel: "Route29Sign1", action: "refresh" }) }));
    vi.unstubAllGlobals();
  });

  // Code-review fix (Critical): both `GET /plan` and `POST /commit` can
  // fail with a route-level 500 -- `{ error: string }`, NOT the
  // `{changes, refusals}` shape formatDiffJson normally sends. Casting the
  // body unconditionally used to crash the dialog (TypeError reading
  // `.refusals.length` off a body with no such field) on exactly the
  // failure path a "no autosave" flow most needs to surface reliably.
  it("a 500 from GET /plan shows an error state instead of crashing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({ error: "project is mid-reload" }) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/project is mid-reload/)).toBeTruthy());
    // Nothing to save is known yet -- Save Changes must not be clickable.
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
    vi.unstubAllGlobals();
  });

  it("a 500 from POST /commit with { error } (not { changes, refusals }) shows the error, doesn't crash, and doesn't call onCommitted", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [] }) })
      .mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.resolve({ error: "disk write failed" }) });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={onCommitted} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Save Changes" }))).not.toThrow();
    await waitFor(() => expect(screen.getByText(/disk write failed/)).toBeTruthy());
    expect(onCommitted).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // Code-review fix (Important #1): mirrors WarpDestinationModal.test.tsx's
  // own "focuses the close button on mount and calls onClose on Escape"
  // regression test for the exact same bug class -- without focus moving
  // INTO the dialog on mount, a keyboard Escape never reaches this
  // component's own onKeyDown handler at all (it keeps bubbling from
  // whatever element opened the dialog, outside this subtree).
  it("focuses the Cancel button on mount and calls onCancel on Escape", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) }));
    const onCancel = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={onCancel} />);

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("Save posts the loaded plan's fingerprint", async () => {
    const plan = { changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [], fingerprint: "fp1" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(plan) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={onCommitted} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onCommitted).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/edit/PalletTown/commit", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fingerprint: "fp1" }) }));
    vi.unstubAllGlobals();
  });

  it("409 re-renders with the new plan and notice, keeps Save Changes enabled, and does not call onCommitted", async () => {
    const plan = { changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [], fingerprint: "fp1" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(plan) })
      .mockResolvedValueOnce({ ok: false, status: 409, json: () => Promise.resolve({ changes: [{ path: "b", kind: "text", summary: "b changed" }], refusals: [], fingerprint: "fp2", notice: { code: "PLAN_CHANGED", subject: "PalletTown", message: "Changes were made since you opened Save", fix: "Review the updated changes and save again" } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<SaveDialog mapName="PalletTown" onCommitted={onCommitted} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.getByText("b changed")).toBeTruthy());
    expect(screen.getByText("Changes were made since you opened Save")).toBeTruthy();
    expect(screen.getByText("Review the updated changes and save again")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(false);
    expect(onCommitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onCommitted).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/edit/PalletTown/commit", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fingerprint: "fp2" }) }));
    expect(screen.queryByText("Changes were made since you opened Save")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("the Save Changes button is disabled when the plan has fingerprint: null", async () => {
    const plan = { changes: [{ path: "a", kind: "binary", summary: "a changed" }], refusals: [], fingerprint: null };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(plan) }));
    render(<SaveDialog mapName="PalletTown" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("a changed")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
    vi.unstubAllGlobals();
  });
  it("renders one tileset effects row per entry with its maps", async () => {
    const plan = {
      changes: [{ path: "data/layouts/A/blocks.bin", kind: "binary", summary: "A blocks changed" }],
      refusals: [],
      tilesetEffects: [
        { path: "data/tilesets/primary/general/metatiles.bin", maps: ["A", "B", "C"] },
        { path: "data/tilesets/secondary/x/metatiles.bin", maps: ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "M9", "M10"] },
      ],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => plan }));
    render(<SaveDialog mapName="A" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("data/tilesets/primary/general/metatiles.bin")).toBeTruthy());
    expect(screen.getByText("data/tilesets/secondary/x/metatiles.bin")).toBeTruthy();
    expect(screen.getByText("affects: A, B, C")).toBeTruthy();
    expect(screen.getByText("affects: M1, M2, M3, M4, M5, M6, M7, M8 and 2 more")).toBeTruthy();
    function effectContainer(path: string): HTMLElement {
      let element: HTMLElement | null = screen.getByText(path);
      while (element && !element.textContent?.includes("affects:")) element = element.parentElement;
      expect(element).not.toBeNull();
      return element!;
    }
    const primary = effectContainer("data/tilesets/primary/general/metatiles.bin");
    const secondary = effectContainer("data/tilesets/secondary/x/metatiles.bin");
    expect(primary.textContent).toContain("affects: A, B, C");
    expect(primary.textContent).not.toContain("data/tilesets/secondary/x/metatiles.bin");
    expect(secondary.textContent).toContain("affects: M1, M2, M3, M4, M5, M6, M7, M8 and 2 more");
    expect(secondary.textContent).not.toContain("data/tilesets/primary/general/metatiles.bin");
    expect(screen.getAllByText(/^affects:/)).toHaveLength(2);
    expect(screen.queryByText(/\bM9\b/)).toBeNull();
  });

  it("renders no tileset effects row when the field is absent", async () => {
    const plan = { changes: [{ path: "data/layouts/A/blocks.bin", kind: "binary", summary: "A blocks changed" }], refusals: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => plan }));
    render(<SaveDialog mapName="A" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("A blocks changed")).toBeTruthy());
    expect(screen.queryByText(/affects:/)).toBeNull();
  });
});
