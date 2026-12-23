import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EventInspector, type SelectedEvent } from "../src/components/EventInspector.js";

const objectEvent: SelectedEvent = {
  kind: "object", index: 0, x: 5, y: 6, elevation: 3,
  graphicsId: "OBJ_EVENT_GFX_BOY_1", movementType: "MOVEMENT_TYPE_FACE_DOWN",
};

// Real WarpEvent.destWarpId is a STRING (packages/core/src/load/maps.ts) --
// a positional index into another map's warp_events array that is
// frequently a symbolic constant (e.g. WARP_ID_NONE) rather than a numeric
// literal, per events.ts's own doc comment. The plan's own illustrative
// test used a number literal here; adapted to the real type.
const warpEvent: SelectedEvent = {
  kind: "warp", index: 0, x: 1, y: 1, elevation: 0, destMap: "PalletTown", destWarpId: "2",
};

// No @testing-library/jest-dom in this repo (confirmed against
// CollisionPalette.test.tsx/Toolbar.test.tsx: no matcher extension
// anywhere under packages/ui/test) -- toBeInTheDocument/toHaveValue are not
// real assertions here. Presence is read via .toBeNull()/.toBeTruthy() on
// the query result, and input values via the DOM `.value` property (always
// a string on an <input>, even type="number" -- compared as such below).
describe("EventInspector", () => {
  it("with no selection, shows the empty state without an Add Event control and no field editors", () => {
    render(<EventInspector selected={null} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect(screen.getByText("No event selected.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /add event/i })).toBeNull();
    expect(screen.queryByLabelText("X")).toBeNull();
  });

  it("with a selected object event, shows editable X/Y/elevation fields pre-filled with its current values", () => {
    render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect((screen.getByLabelText("X") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Y") as HTMLInputElement).value).toBe("6");
    expect((screen.getByLabelText("Elevation") as HTMLInputElement).value).toBe("3");
  });

  it("editing X and blurring calls onMove with the event's kind/index and the new x", () => {
    const onMove = vi.fn();
    render(<EventInspector selected={objectEvent} onMove={onMove} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    fireEvent.change(screen.getByLabelText("X"), { target: { value: "9" } });
    fireEvent.blur(screen.getByLabelText("X"));
    expect(onMove).toHaveBeenCalledWith({ kind: "object", index: 0, x: 9, y: 6, elevation: 3 });
  });

  it("clicking Delete calls onDelete with the selected event's kind/index", () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledWith({ kind: "object", index: 0 });
  });

  it("a warp event additionally shows Dest Map / Dest Warp fields (read-only, real destWarpId is a string), an object event does not", () => {
    const { unmount } = render(<EventInspector selected={warpEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    const destMap = screen.getByLabelText("Dest Map") as HTMLInputElement;
    const destWarp = screen.getByLabelText("Dest Warp") as HTMLInputElement;
    expect(destMap.value).toBe("PalletTown");
    expect(destWarp.value).toBe("2");
    expect(destMap.readOnly).toBe(true);
    expect(destWarp.readOnly).toBe(true);
    unmount();

    render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect(screen.queryByLabelText("Dest Map")).toBeNull();
  });

  it("resyncs its draft when the selected event's own reference changes (e.g. a fresh selection or a server round trip)", () => {
    const { rerender } = render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect((screen.getByLabelText("X") as HTMLInputElement).value).toBe("5");

    const moved: SelectedEvent = { ...objectEvent, x: 42 };
    rerender(<EventInspector selected={moved} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect((screen.getByLabelText("X") as HTMLInputElement).value).toBe("42");
  });

  it("a coord event's open-ended fields don't crash the inspector and its `type` shows as a subtitle, not a labelled field", () => {
    const coordEvent: SelectedEvent = {
      kind: "coord", index: 2, x: 3, y: 4, elevation: 0, type: "TRIGGER", var: "VAR_TEMP_1", var_value: "1", script: "EventScript_Foo",
    };
    render(<EventInspector selected={coordEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);
    expect(screen.getByText("TRIGGER")).toBeTruthy();
    expect((screen.getByLabelText("X") as HTMLInputElement).value).toBe("3");
  });

  // The retired Add request guard is now pinned on the existing Duplicate action.
  it("Duplicate disables itself while onDuplicate is in flight, and re-enables once it resolves", async () => {
    let resolveDuplicate!: () => void;
    const onDuplicate = vi.fn(() => new Promise<void>((resolve) => { resolveDuplicate = resolve; }));
    render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} onDuplicate={onDuplicate} />);

    const button = screen.getByRole("button", { name: /duplicate/i }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);

    // A second click while still pending must not fire onDuplicate again.
    fireEvent.click(button);
    expect(onDuplicate).toHaveBeenCalledTimes(1);

    resolveDuplicate();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("Delete disables itself while onDelete is in flight, and re-enables once it resolves", async () => {
    let resolveDelete!: () => void;
    const onDelete = vi.fn(() => new Promise<void>((resolve) => { resolveDelete = resolve; }));
    render(<EventInspector selected={objectEvent} onMove={vi.fn()} onDelete={onDelete} />);

    const button = screen.getByRole("button", { name: /delete/i }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);

    fireEvent.click(button);
    expect(onDelete).toHaveBeenCalledTimes(1);

    resolveDelete();
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});

describe("EventInspector Duplicate (Plan 10b D6)", () => {
  const props = { onMove: vi.fn(), onDelete: vi.fn().mockResolvedValue(undefined) };
  const dup = () => screen.getByRole("button", { name: /^duplicat/i }) as HTMLButtonElement;

  it("is disabled with nothing selected", () => {
    render(<EventInspector selected={null} {...props} onDuplicate={vi.fn().mockResolvedValue(undefined)} />);
    expect(dup().disabled).toBe(true);
  });

  it("calls onDuplicate once and is disabled while in flight", async () => {
    let resolve!: () => void;
    const onDuplicate = vi.fn(() => new Promise<void>((r) => { resolve = r; }));
    render(<EventInspector selected={objectEvent} {...props} onDuplicate={onDuplicate} />);
    fireEvent.click(dup());
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(dup().disabled).toBe(true);
    expect((screen.getByRole("button", { name: /delete/i }) as HTMLButtonElement).disabled).toBe(true);
    resolve();
    await waitFor(() => expect(dup().disabled).toBe(false));
  });

  it("is disabled while a Delete is in flight", () => {
    render(<EventInspector selected={objectEvent} {...props} onDelete={vi.fn(() => new Promise<void>(() => {}))} onDuplicate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(dup().disabled).toBe(true);
  });

  it("duplicateDisabledReason disables it and becomes the title", () => {
    render(<EventInspector selected={objectEvent} {...props} onDuplicate={vi.fn()} duplicateDisabledReason="The map already has 64 object events" />);
    expect(dup().disabled).toBe(true);
    expect(dup().title).toBe("The map already has 64 object events");
  });
});

describe("EventInspector script link", () => {
  const stub = () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ path: "C:/p/data/s.inc", line: 4 }) }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const show = (selected: SelectedEvent) =>
    render(<EventInspector selected={selected} onMove={vi.fn()} onDelete={vi.fn().mockResolvedValue(undefined)} />);

  it("links the selected object's script", async () => {
    stub();
    show({ ...objectEvent, kind: "object", script: "Town_Script" });
    const a = await screen.findByRole("link", { name: "Open in editor" });
    expect(a.getAttribute("href")).toBe("vscode://file/C:/p/data/s.inc:4");
    vi.unstubAllGlobals();
  });

  it("sends no request for a warp", () => {
    const fetchMock = stub();
    show(warpEvent);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
