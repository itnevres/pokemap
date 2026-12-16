import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Toolbar, type ToolKind } from "../src/components/Toolbar.js";

const ALL_TOOLS: ToolKind[] = ["pencil", "rect", "bucket", "dropper", "shift", "collision", "sign", "editBlock", "terrain"];

// No @testing-library/jest-dom in this repo (confirmed: no matcher
// extension anywhere under packages/ui/test) -- toHaveAttribute/
// toBeDisabled/toBeEnabled/toBeInTheDocument are not real matchers here.
// Every assertion below reads the DOM directly instead, mirroring
// CollisionPalette.test.tsx's own `.getAttribute("aria-pressed")` and
// MetatilePalette.test.tsx's own established convention.

describe("Toolbar", () => {
  const baseProps = {
    activeToolKind: "pencil" as const,
    onSelectTool: vi.fn(),
    isDirty: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    canUndo: false,
    canRedo: false,
    onOpenSave: vi.fn(),
    onDiscard: vi.fn(),
    onOpenIndicator: vi.fn(),
    // Every tool available by default -- these tests exercise rendering/
    // selection/undo-redo/dirty concerns, orthogonal to availability. The
    // availability-specific behaviour has its own dedicated tests below.
    availableTools: ALL_TOOLS,
  };

  it("renders one button per tool (including Sign) and marks the active one aria-pressed", () => {
    render(<Toolbar {...baseProps} />);
    expect(screen.getByRole("button", { name: "Pencil" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Rect" }).getAttribute("aria-pressed")).toBe("false");
    for (const name of ["Pencil", "Rect", "Bucket", "Dropper", "Shift", "Collision tool", "Sign", "Terrain"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
  });

  it("clicking a tool button calls onSelectTool with that tool's kind", () => {
    const onSelectTool = vi.fn();
    render(<Toolbar {...baseProps} onSelectTool={onSelectTool} />);
    fireEvent.click(screen.getByRole("button", { name: "Bucket" }));
    expect(onSelectTool).toHaveBeenCalledWith("bucket");
  });

  it("G selects the Sign tool", () => {
    const onSelectTool = vi.fn();
    render(<Toolbar {...baseProps} activeToolKind={null} onSelectTool={onSelectTool} />);
    fireEvent.keyDown(window, { key: "g" });
    expect(onSelectTool).toHaveBeenCalledWith("sign");
    expect(screen.getByRole("button", { name: "Sign" }).getAttribute("title")).toBe("Sign (G)");
  });

  it("undo/redo buttons are disabled when canUndo/canRedo are false, enabled and clickable otherwise", () => {
    const onUndo = vi.fn();
    const { rerender } = render(<Toolbar {...baseProps} />);
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<Toolbar {...baseProps} canUndo={true} onUndo={onUndo} />);
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalled();
  });

  it("shows a dirty indicator only when isDirty is true, and the Save button is disabled when not dirty", () => {
    const { rerender } = render(<Toolbar {...baseProps} isDirty={false} />);
    expect(screen.queryByTestId("dirty-indicator")).toBeNull();
    expect((screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<Toolbar {...baseProps} isDirty={true} />);
    expect(screen.getByTestId("dirty-indicator")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("clicking the Save button calls onOpenSave", () => {
    const onOpenSave = vi.fn();
    render(<Toolbar {...baseProps} isDirty={true} onOpenSave={onOpenSave} />);
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(onOpenSave).toHaveBeenCalled();
  });

  // Plan 2 follow-up 5: Discard Changes -- gated on isDirty the same
  // "nothing to act on" posture as Save above, but its own separate button.
  it("Discard Changes is disabled when not dirty, enabled and calls onDiscard when dirty", () => {
    const onDiscard = vi.fn();
    const { rerender } = render(<Toolbar {...baseProps} isDirty={false} onDiscard={onDiscard} />);
    expect((screen.getByRole("button", { name: "Discard Changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
    expect(onDiscard).not.toHaveBeenCalled();

    rerender(<Toolbar {...baseProps} isDirty={true} onDiscard={onDiscard} />);
    expect((screen.getByRole("button", { name: "Discard Changes" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard Changes" }));
    expect(onDiscard).toHaveBeenCalled();
  });

  // Task 17: Pok\u00e9mon Indicator is a one-shot composer flow (opens PokemonIndicatorDialog), not
  // a paint tool -- separate from TOOLS and never gated by availableTools,
  // so it should be enabled and clickable regardless of what's available.
  it("clicking Pok\u00e9mon Indicator calls onOpenIndicator", () => {
    const onOpenIndicator = vi.fn();
    render(<Toolbar {...baseProps} availableTools={[]} onOpenIndicator={onOpenIndicator} />);
    const btn = screen.getByRole("button", { name: "Pok\u00e9mon Indicator" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onOpenIndicator).toHaveBeenCalled();
  });

  // Code-review fix: pencil/rect/bucket/dropper/shift used to render fully
  // active/clickable while resolving to a no-op MapCanvas activeTool --
  // indistinguishable from a genuinely working tool. Only tools named in
  // `availableTools` should look and behave clickable.
  describe("tool availability", () => {
    const onSelectTool = vi.fn();

    it("disables every tool not in availableTools, and leaves available ones enabled", () => {
      render(<Toolbar {...baseProps} activeToolKind={null} availableTools={["collision"]} />);
      for (const name of ["Pencil", "Rect", "Bucket", "Dropper", "Shift", "Sign"]) {
        expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
      }
      expect((screen.getByRole("button", { name: "Collision tool" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("clicking a disabled (unavailable) tool never calls onSelectTool", () => {
      onSelectTool.mockClear();
      render(<Toolbar {...baseProps} activeToolKind={null} availableTools={["collision"]} onSelectTool={onSelectTool} />);
      fireEvent.click(screen.getByRole("button", { name: "Pencil" }));
      expect(onSelectTool).not.toHaveBeenCalled();
    });

    it("clicking an available tool still calls onSelectTool", () => {
      onSelectTool.mockClear();
      render(<Toolbar {...baseProps} activeToolKind={null} availableTools={["collision"]} onSelectTool={onSelectTool} />);
      fireEvent.click(screen.getByRole("button", { name: "Collision tool" }));
      expect(onSelectTool).toHaveBeenCalledWith("collision");
    });
  });

  describe("Toolbar -- icon, label and tooltip (Plan 9 D5)", () => {
    it("each tool shows an aria-hidden icon and its capitalised label, tooltip names the shortcut", () => {
      render(<Toolbar {...baseProps} availableTools={ALL_TOOLS} />);
      const expected = [["Pencil", "P"], ["Rect", "R"], ["Bucket", "B"], ["Dropper", "I"], ["Shift", "S"], ["Collision", "C"], ["Sign", "G"]];
      for (const [label, key] of expected) {
        // P11-4: the Collision tool's accessible name is "Collision tool"; its visible label and title stay "Collision".
        const btn = screen.getByRole("button", { name: label === "Collision" ? "Collision tool" : label });
        expect(btn.getAttribute("title")).toBe(`${label} (${key})`);
        expect(btn.textContent).toBe(label);
        const svg = btn.querySelector("svg")!;
        expect(svg.getAttribute("aria-hidden")).toBe("true");
      }
    });
    it("a disabled tool keeps its reason title instead of the shortcut", () => {
      render(<Toolbar {...baseProps} availableTools={[]} unavailableTitle="this map's .blk is flagged non-writable: x" />);
      expect(screen.getByRole("button", { name: "Pencil" }).getAttribute("title")).toBe("this map's .blk is flagged non-writable: x");
    });
    it("Undo and Redo tooltips name their shortcuts", () => {
      render(<Toolbar {...baseProps} />);
      expect(screen.getByRole("button", { name: "Undo" }).getAttribute("title")).toBe("Undo (Ctrl+Z)");
      expect(screen.getByRole("button", { name: "Redo" }).getAttribute("title")).toBe("Redo (Ctrl+Y)");
    });
  });

  // Task 14b (N7): the Edit block tool follows the paint tools in the toolbar order (Plan 14B-5a appends Terrain
  // after it), titled with the K shortcut, and carries the same inline-SVG icon as every other tool.
  describe("Edit block tool (Task 14b)", () => {
    it("shows Edit block (K) just before Terrain", () => {
      render(<Toolbar {...baseProps} tools={ALL_TOOLS} availableTools={ALL_TOOLS} />);
      const buttons = Array.from(screen.getByRole("group", { name: "Tools" }).querySelectorAll("button"));
      expect(buttons.at(-1)!.textContent).toBe("Terrain");
      const last = buttons.at(-2)!;
      expect(last.getAttribute("title")).toBe("Edit block (K)");
      expect(last.textContent).toBe("Edit block");
      expect(last.querySelector("svg")).not.toBeNull();
      // The accessible name follows the toolbar's usual rule for a tool.
      expect(screen.getByRole("button", { name: /Edit block/ })).toBe(last);
    });

    it("K selects Edit block", () => {
      const onSelectTool = vi.fn();
      render(<Toolbar {...baseProps} activeToolKind={null} onSelectTool={onSelectTool} />);
      fireEvent.keyDown(window, { key: "k" });
      expect(onSelectTool).toHaveBeenCalledWith("editBlock");
    });
  });

  // Task 14B-5a: the Terrain tool has no shortcut -- an empty key never matches, and its title is just "Terrain".
  describe("Terrain tool", () => {
    it("shows the Terrain button last, with no shortcut hint in its title", () => {
      render(<Toolbar {...baseProps} tools={ALL_TOOLS} availableTools={ALL_TOOLS} />);
      const group = screen.getByRole("group", { name: "Tools" });
      const buttons = Array.from(group.querySelectorAll("button"));
      const last = buttons.at(-1)!;
      expect(last.getAttribute("title")).toBe("Terrain");
      expect(last.textContent).toBe("Terrain");
      expect(screen.getByRole("button", { name: "Terrain" })).toBe(last);
    });

    it("pressing t selects nothing (terrain has no shortcut)", () => {
      const onSelectTool = vi.fn();
      render(<Toolbar {...baseProps} activeToolKind={null} onSelectTool={onSelectTool} tools={ALL_TOOLS} availableTools={ALL_TOOLS} />);
      fireEvent.keyDown(window, { key: "t" });
      fireEvent.keyDown(window, { key: "" });
      expect(onSelectTool).not.toHaveBeenCalled();
    });

    it('clicking the Terrain button calls onSelectTool("terrain")', () => {
      const onSelectTool = vi.fn();
      render(<Toolbar {...baseProps} activeToolKind={null} onSelectTool={onSelectTool} tools={ALL_TOOLS} availableTools={ALL_TOOLS} />);
      fireEvent.click(screen.getByRole("button", { name: "Terrain" }));
      expect(onSelectTool).toHaveBeenCalledWith("terrain");
    });
  });
});
