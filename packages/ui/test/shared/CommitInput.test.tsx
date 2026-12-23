import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { CommitInput } from "../../src/shared/EncounterTableView.js";

describe("CommitInput", () => {
  it("keeps and sends a value typed before the mount's effects run", async () => {
    // Rendered outside act on purpose: act would flush the effects first and hide the race. The observer fires as
    // soon as the input is in the DOM, ahead of React's scheduled effects.
    const onCommit = vi.fn();
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    try {
      const inDom = new Promise<void>((resolve) => {
        new MutationObserver((_records, observer) => { observer.disconnect(); resolve(); }).observe(container, { childList: true });
      });
      root.render(<CommitInput label="percent" type="number" value={70} disabled={false} onCommit={onCommit} />);
      await inDom;
      const input = screen.getByLabelText("percent") as HTMLInputElement;
      fireEvent.change(input, { target: { value: "80" } });
      expect(input.value).toBe("80");
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onCommit.mock.calls).toEqual([["80"]]);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("a new staged value replaces the draft; the same value again leaves it alone", () => {
    const at = (value: number) => <CommitInput label="percent" type="number" value={value} disabled={false} onCommit={() => {}} />;
    const { rerender } = render(at(70));
    const input = screen.getByLabelText("percent") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "80" } });
    rerender(at(70));
    expect(input.value).toBe("80");
    rerender(at(75));
    expect(input.value).toBe("75");
  });

  it("Enter sends once: the blur a browser fires when the request disables the field does not send again", () => {
    const onCommit = vi.fn();
    const at = (value: number, disabled: boolean) => <CommitInput label="percent" type="number" value={value} disabled={disabled} onCommit={onCommit} />;
    const { rerender } = render(at(70, false));
    const input = screen.getByLabelText("percent") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "80" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(at(70, true));
    fireEvent.blur(input); // jsdom does not blur a focused input that becomes disabled; Chrome does
    expect(onCommit.mock.calls).toEqual([["80"]]);
  });

  it("leaving the field still sends a value typed after Enter, the same one again included", () => {
    const onCommit = vi.fn();
    const at = (value: number) => <CommitInput label="percent" type="number" value={value} disabled={false} onCommit={onCommit} />;
    const { rerender } = render(at(70));
    const input = screen.getByLabelText("percent") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "80" } });
    fireEvent.keyDown(input, { key: "Enter" });
    rerender(at(80));
    rerender(at(70)); // Undo put the old value back
    fireEvent.change(input, { target: { value: "80" } });
    fireEvent.blur(input);
    expect(onCommit.mock.calls).toEqual([["80"], ["80"]]);
  });
});
