import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HeaderPanel, useChangeCount } from "../../src/shared/HeaderPanel.js";
import type { HeaderFields } from "../../src/shared/headerModel.js";
import { gbaHeaderFields } from "../../src/gba/headerFields.js";
import { gbcHeaderFields } from "../../src/gbc/headerFields.js";
import { gbaHeaderPayload, gbcHeaderPayload } from "./headerFixtures.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SESSION = { isDirty: true, canUndo: true, canRedo: false };
type Answer = { status?: number; body: unknown } | { reject: Error } | (() => Promise<{ status?: number; body: unknown }>);
interface Call { method: string; body: Record<string, unknown> | null }

/** A scripted hub: GET answers `get()`, each POST answers the next entry of `posts`. */
function hub(get: () => unknown, posts: Answer[] = []) {
  const calls: Call[] = [];
  const queue = [...posts];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null });
    let answer: { status?: number; body: unknown };
    if (method === "GET") answer = { status: 200, body: get() };
    else {
      const next = queue.shift() ?? { status: 500, body: { error: "unscripted POST" } };
      if (typeof next === "function") answer = await next();
      else if ("reject" in next) throw next.reject;
      else answer = next;
    }
    const status = answer.status ?? 200;
    return { ok: status < 400, status, json: async () => answer.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, posts: () => calls.filter(c => c.method === "POST"), gets: () => calls.filter(c => c.method === "GET") };
}

function open(fields: HeaderFields, mapName: string, over: { reloadKey?: number; applyFlags?: () => void } = {}) {
  const applyFlags = over.applyFlags ?? vi.fn();
  const view = render(<HeaderPanel mapName={mapName} fields={fields} session={{ applyFlags }} reloadKey={over.reloadKey ?? 0} defaultOpen />);
  const again = (reloadKey: number) => view.rerender(<HeaderPanel mapName={mapName} fields={fields} session={{ applyFlags }} reloadKey={reloadKey} defaultOpen />);
  return { applyFlags, again };
}
const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const commit = (label: string, value: string) => { const input = screen.getByLabelText(label); fireEvent.change(input, { target: { value } }); fireEvent.keyDown(input, { key: "Enter" }); };

describe("HeaderPanel", () => {
  it("starts collapsed and opens on click", async () => {
    hub(() => gbaHeaderPayload());
    render(<HeaderPanel mapName="LittlerootTown" fields={gbaHeaderFields} session={{ applyFlags: vi.fn() }} />);
    expect(screen.queryByLabelText("music")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Map header/ }));
    await screen.findByLabelText("music");
    expect(select("music").value).toBe("MUS_LITTLEROOT");
  });

  it("GBA: renders the ten scalars as selects, booleans included, with a GET and no session opened", async () => {
    const server = hub(() => gbaHeaderPayload());
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    expect(screen.getAllByRole("combobox")).toHaveLength(10);
    expect(["music", "weather", "map_type", "region_map_section", "battle_scene", "requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"]
      .map(k => select(k).value)).toEqual(["MUS_LITTLEROOT", "WEATHER_SUNNY", "MAP_TYPE_TOWN", "MAPSEC_LITTLEROOT_TOWN", "MAP_BATTLE_SCENE_NORMAL", "false", "true", "false", "true", "true"]);
    expect(server.calls).toEqual([{ method: "GET", body: null }]);
  });

  it("GBC: renders the six fields and no tileset", async () => {
    hub(() => gbcHeaderPayload());
    open(gbcHeaderFields, "NewBarkTown");
    await screen.findByLabelText("environment");
    expect(screen.getAllByRole("combobox")).toHaveLength(6);
    for (const k of ["environment", "landmark", "music", "phoneFlag", "palette", "fishingGroup"]) expect(screen.getByLabelText(k)).toBeTruthy();
    expect(screen.queryByLabelText(/tileset/i)).toBeNull();
  });

  it("GBA posts exactly { key, value }: a constant as text, a boolean as a boolean", async () => {
    const server = hub(() => gbaHeaderPayload(), [
      { body: { ...gbaHeaderPayload({ music: "MUS_ROUTE101" }), session: SESSION } },
      { body: { ...gbaHeaderPayload({ music: "MUS_ROUTE101", allow_cycling: false }), session: SESSION } },
    ]);
    const { applyFlags } = open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    pick("music", "MUS_ROUTE101");
    await waitFor(() => expect(select("music").value).toBe("MUS_ROUTE101"));
    await waitFor(() => expect(select("music").disabled).toBe(false));
    pick("allow_cycling", "false");
    await waitFor(() => expect(select("allow_cycling").value).toBe("false"));
    expect(server.posts().map(p => p.body)).toEqual([{ key: "music", value: "MUS_ROUTE101" }, { key: "allow_cycling", value: false }]);
    expect(applyFlags).toHaveBeenCalledWith(SESSION);
  });

  it("the control shows what the server stored, not what was picked", async () => {
    hub(() => gbaHeaderPayload(), [{ body: { ...gbaHeaderPayload({ music: "MUS_ROUTE102" }), session: SESSION } }]);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    pick("music", "MUS_ROUTE101");
    await waitFor(() => expect(select("music").value).toBe("MUS_ROUTE102"));
  });

  it("a text field commits on blur as well as on Enter", async () => {
    const payload = gbaHeaderPayload();
    const noOptions = { ...payload, options: { ...payload.options, music: [] } };
    const server = hub(() => noOptions, [{ body: { ...noOptions, header: { ...noOptions.header, music: "MUS_CUSTOM" }, session: SESSION } }]);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    const input = screen.getByLabelText("music") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "MUS_CUSTOM" } });
    fireEvent.blur(input);
    await waitFor(() => expect(server.posts().map(p => p.body)).toEqual([{ key: "music", value: "MUS_CUSTOM" }]));
  });

  it("a collapsed panel reads once; opening it and a reloadKey move read again", async () => {
    const server = hub(() => gbaHeaderPayload());
    const view = render(<HeaderPanel mapName="LittlerootTown" fields={gbaHeaderFields} session={{ applyFlags: vi.fn() }} reloadKey={0} />);
    await waitFor(() => expect(server.gets()).toHaveLength(1));
    view.rerender(<HeaderPanel mapName="LittlerootTown" fields={gbaHeaderFields} session={{ applyFlags: vi.fn() }} reloadKey={1} />);
    expect(server.gets()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Map header/ }));
    await waitFor(() => expect(server.gets()).toHaveLength(2));
    view.rerender(<HeaderPanel mapName="LittlerootTown" fields={gbaHeaderFields} session={{ applyFlags: vi.fn() }} reloadKey={2} />);
    await waitFor(() => expect(server.gets()).toHaveLength(3));
  });

  it("GBC posts exactly { key, value }, the phone flag as TRUE or FALSE text", async () => {
    const server = hub(() => gbcHeaderPayload(), [{ body: { ...gbcHeaderPayload({ phoneFlag: "TRUE" }), session: SESSION } }]);
    open(gbcHeaderFields, "NewBarkTown");
    await screen.findByLabelText("phoneFlag");
    pick("phoneFlag", "TRUE");
    await waitFor(() => expect(select("phoneFlag").value).toBe("TRUE"));
    expect(server.posts().map(p => p.body)).toEqual([{ key: "phoneFlag", value: "TRUE" }]);
  });

  it("a compound GBC music shows as the first (current) option, is selected, and survives an edit of another field", async () => {
    const compound = "MUSIC_NEW_BARK_TOWN, MUSIC_ROUTE_29";
    const staged = gbcHeaderPayload({ music: compound }, []);
    staged.original.music = compound;
    const server = hub(() => staged, [{ body: { ...staged, header: { ...staged.header, palette: "PALETTE_NITE" }, pending: ["palette"], session: SESSION } }]);
    open(gbcHeaderFields, "NewBarkTown");
    await screen.findByLabelText("music");
    const options = [...select("music").options].map(o => [o.value, o.textContent]);
    expect(options[0]).toEqual([compound, `${compound} (current)`]);
    expect(options).toHaveLength(3);
    expect(select("music").value).toBe(compound);
    pick("palette", "PALETTE_NITE");
    await waitFor(() => expect(select("palette").value).toBe("PALETTE_NITE"));
    expect(select("music").value).toBe(compound);
    expect(server.posts().map(p => p.body)).toEqual([{ key: "palette", value: "PALETTE_NITE" }]);
  });

  it("a refused constant shows the server text, offers closest matches, and a click retries the same field with that match", async () => {
    const refused = { status: 400, body: { error: "LittlerootTown: unknown constant MAPSEC_ROUTE", code: "UNKNOWN_CONSTANT", closest: ["MAPSEC_ROUTE_101", "MAPSEC_ROUTE_102"] } };
    const free = (staged?: string) => { const p = gbaHeaderPayload(staged ? { region_map_section: staged } : {}); p.options.regionMapSection = []; return p; };
    const server = hub(() => free(), [refused, { body: { ...free("MAPSEC_ROUTE_101"), session: SESSION } }]);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("region_map_section");
    expect((screen.getByLabelText("region_map_section") as HTMLInputElement).tagName).toBe("INPUT");
    commit("region_map_section", "MAPSEC_ROUTE");
    await screen.findByText("LittlerootTown: unknown constant MAPSEC_ROUTE");
    // The refused draft is not left in the field: it shows the staged value again, and the staged payload was re-read.
    expect((screen.getByLabelText("region_map_section") as HTMLInputElement).value).toBe("MAPSEC_LITTLEROOT_TOWN");
    expect(server.gets().length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "MAPSEC_ROUTE_101" }));
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    expect(server.posts()[1]!.body).toEqual({ key: "region_map_section", value: "MAPSEC_ROUTE_101" });
    // The retry's reply stages the picked match: the field shows it, and the refusal is gone.
    await waitFor(() => expect((screen.getByLabelText("region_map_section") as HTMLInputElement).value).toBe("MAPSEC_ROUTE_101"));
    expect(screen.queryByText(/unknown constant/)).toBeNull();
  });

  it("shows a 409 ownership refusal verbatim, keeps the staged value and does not apply flags", async () => {
    const text = "NewBarkTown: Route29 holds unsaved edits to data/maps/maps.asm; save or discard them there first.";
    const server = hub(() => gbcHeaderPayload(), [{ status: 409, body: { error: text, code: "NOT_OWNER" } }]);
    const { applyFlags } = open(gbcHeaderFields, "NewBarkTown");
    await screen.findByLabelText("palette");
    pick("palette", "PALETTE_NITE");
    await screen.findByText(text);
    expect(select("palette").value).toBe("PALETTE_DAY");
    expect(applyFlags).not.toHaveBeenCalled();
    expect(server.gets().length).toBe(2);
    expect(screen.queryByRole("button", { name: /Discard/ })).toBeNull();
  });

  it("a lost request shows its text and re-reads the staged header", async () => {
    const server = hub(() => gbcHeaderPayload(), [{ reject: new Error("network down") }]);
    open(gbcHeaderFields, "NewBarkTown");
    await screen.findByLabelText("palette");
    pick("palette", "PALETTE_NITE");
    await screen.findByText("network down");
    await waitFor(() => expect(server.gets().length).toBe(2));
    expect(select("palette").value).toBe("PALETTE_DAY");
    expect(select("palette").disabled).toBe(false);
  });

  it("locks every control and the collapse button while a request is in flight, then releases them", async () => {
    const gate: { release?: () => void } = {};
    const slow = () => new Promise<{ body: unknown }>(resolve => { gate.release = () => resolve({ body: { ...gbaHeaderPayload({ weather: "WEATHER_RAIN" }), session: SESSION } }); });
    const server = hub(() => gbaHeaderPayload(), [slow]);
    const { applyFlags } = open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("weather");
    pick("weather", "WEATHER_RAIN");
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    await waitFor(() => expect(select("weather").disabled).toBe(true));
    for (const box of screen.getAllByRole("combobox")) expect((box as HTMLSelectElement).disabled).toBe(true);
    const toggle = screen.getByRole("button", { name: /Map header/ }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    gate.release!();
    await waitFor(() => expect(select("weather").value).toBe("WEATHER_RAIN"));
    expect(select("weather").disabled).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(applyFlags).toHaveBeenCalledWith(SESSION);
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("weather")).toBeNull();
  });

  it("never sends an empty text draft", async () => {
    const free = gbaHeaderPayload();
    free.options.music = [];
    const server = hub(() => free);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    commit("music", "   ");
    await screen.findByText("music must not be empty");
    expect(server.posts()).toHaveLength(0);
    expect((screen.getByLabelText("music") as HTMLInputElement).value).toBe("MUS_LITTLEROOT");
  });

  it("marks a changed field with its original value, and Discard posts the original back", async () => {
    const changed = gbaHeaderPayload({ music: "MUS_ROUTE101", show_map_name: false });
    const server = hub(() => changed, [{ body: { ...gbaHeaderPayload({ show_map_name: false }), session: SESSION } }]);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("music");
    expect(screen.getByText("changed (was MUS_LITTLEROOT)")).toBeTruthy();
    expect(screen.getByText("changed (was true)")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Discard / })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Discard music" }));
    await waitFor(() => expect(select("music").value).toBe("MUS_LITTLEROOT"));
    expect(server.posts().map(p => p.body)).toEqual([{ key: "music", value: "MUS_LITTLEROOT" }]);
    expect(screen.queryByText("changed (was MUS_LITTLEROOT)")).toBeNull();
    expect(screen.getByText("changed (was true)")).toBeTruthy();
  });

  it("Discard of a boolean sends the original as a boolean", async () => {
    const server = hub(() => gbaHeaderPayload({ show_map_name: false }), [{ body: { ...gbaHeaderPayload(), session: SESSION } }]);
    open(gbaHeaderFields, "LittlerootTown");
    await screen.findByLabelText("show_map_name");
    fireEvent.click(screen.getByRole("button", { name: "Discard show_map_name" }));
    await waitFor(() => expect(select("show_map_name").value).toBe("true"));
    expect(server.posts().map(p => p.body)).toEqual([{ key: "show_map_name", value: true }]);
  });

  it("reads the staged header again when reloadKey moves (Undo, Redo, save), never showing a stale value", async () => {
    let current = gbaHeaderPayload({ music: "MUS_ROUTE101" });
    const server = hub(() => current);
    const { again } = open(gbaHeaderFields, "LittlerootTown", { reloadKey: 1 });
    await waitFor(() => expect(select("music").value).toBe("MUS_ROUTE101"));
    expect(server.gets()).toHaveLength(1);
    current = gbaHeaderPayload(); // the undo restored the file's music
    again(1);
    expect(server.gets()).toHaveLength(1);
    again(2);
    await waitFor(() => expect(select("music").value).toBe("MUS_LITTLEROOT"));
    expect(server.gets()).toHaveLength(2);
    expect(screen.queryByText(/changed \(was/)).toBeNull();
  });

  it("shows a refused read's text and no controls", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: "no map Nowhere" }) }) as Response));
    open(gbaHeaderFields, "Nowhere");
    await screen.findByText("no map Nowhere");
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  });
});

describe("useChangeCount", () => {
  it("moves only when a dependency changes identity", () => {
    const seen: number[] = [];
    function Probe({ a, b }: { a: object; b: boolean }) { seen.push(useChangeCount([a, b])); return null; }
    const a = {};
    const view = render(<Probe a={a} b={false} />);
    view.rerender(<Probe a={a} b={false} />);
    view.rerender(<Probe a={a} b />);
    view.rerender(<Probe a={{}} b />);
    expect(seen).toEqual([0, 0, 1, 2]);
  });
});
