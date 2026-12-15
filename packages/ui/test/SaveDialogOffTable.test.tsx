import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SaveDialog } from "../src/components/SaveDialog.js";
import { Toolbar } from "../src/components/Toolbar.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SaveDialog off-table signs (Plan 3 E11)", () => {
  it("lists each sign that would end off-table with its species, and offers no way to rewrite it", async () => {
    const plan = { changes: [], refusals: [], offTableSigns: [
      { scriptLabel: "Route29Sign1", species: ["PIDGEY", "HOOTHOOT"] },
      { scriptLabel: "Route29Sign2", species: ["RATTATA"] },
    ] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(plan) }));
    render(<SaveDialog mapName="Route29" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    const notice = await screen.findByRole("region", { name: "Signs ending off-table" });
    expect(within(notice).getByText("sign Route29Sign1 would end off-table: PIDGEY, HOOTHOOT")).toBeTruthy();
    expect(within(notice).getByText("sign Route29Sign2 would end off-table: RATTATA")).toBeTruthy();
    // The sign entries offer no control at all: the species is never rewritten from here.
    expect(within(notice).queryAllByRole("button")).toEqual([]);
  });

  it("shows no off-table section when the plan carries none", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ changes: [], refusals: [], offTableSigns: [] }) }));
    render(<SaveDialog mapName="Route29" onCommitted={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/no changes/i)).toBeTruthy());
    expect(screen.queryByText(/off-table/)).toBeNull();
  });
});

describe("Toolbar encounters button", () => {
  const props = { activeToolKind: null as null, onSelectTool: vi.fn(), isDirty: false, onUndo: vi.fn(), onRedo: vi.fn(), canUndo: false, canRedo: false, onOpenSave: vi.fn(), onDiscard: vi.fn(), availableTools: [] as never[] };
  it("renders only when a handler is given and calls it", () => {
    const { rerender } = render(<Toolbar {...props} />);
    expect(screen.queryByRole("button", { name: "Edit encounters" })).toBeNull();
    const open = vi.fn();
    rerender(<Toolbar {...props} onOpenEncounters={open} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit encounters" }));
    expect(open).toHaveBeenCalledTimes(1);
  });
});
