import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { ScriptLink } from "../../src/shared/ScriptLink.js";

const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const link = () => screen.queryByRole("link", { name: "Open in editor" });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ScriptLink", () => {
  it("links a known label, encoding the path and keeping the drive colon", async () => {
    const fetchMock = vi.fn(async () => answer({ path: "C:/My Games/#1 100%?/data/s.inc", line: 7 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ScriptLink label=".x" lookup="Town_MapEvents.x" />);
    await waitFor(() => expect(link()).toBeTruthy());
    expect(link()!.getAttribute("href")).toBe("vscode://file/C:/My%20Games/%231%20100%25%3F/data/s.inc:7");
    expect(fetchMock).toHaveBeenCalledWith("/api/script-location/Town_MapEvents.x");
  });

  it("shows text and no link for an unknown label", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ error: "no script label Nope" }, false)));
    await act(async () => { render(<ScriptLink label="Nope" />); });
    expect(screen.getByText("Nope")).toBeTruthy();
    expect(link()).toBeNull();
  });

  it.each([undefined, "0x0", "NULL"])("renders nothing and asks nothing for %s", (label) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<ScriptLink label={label} />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never shows the first label's late answer beside the second label", async () => {
    const pending: ((r: Response) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => pending.push(done))));
    const { rerender } = render(<ScriptLink label="First" />);
    rerender(<ScriptLink label="Second" />);
    await act(async () => { pending[0]!(answer({ path: "C:/p/first.inc", line: 1 })); });
    expect(link()).toBeNull();
    await act(async () => { pending[1]!(answer({ path: "C:/p/second.inc", line: 2 })); });
    expect(link()!.getAttribute("href")).toBe("vscode://file/C:/p/second.inc:2");
    rerender(<ScriptLink label="Third" />);
    expect(link()).toBeNull();
  });
});
