import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { GbcEncounterEditorPayload } from "@pokemap/server/src/encounterPayload.js";
import { WildTablesDialog } from "../../src/shared/WildTablesDialog.js";
import type { EncounterSessionLink } from "../../src/shared/encounterModel.js";
import { gbcWildTablesFields } from "../../src/gbc/wildTablesFields.js";
import { gbcWildTablesPayload } from "./wildTablesFixtures.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SESSION = { isDirty: true, canUndo: true, canRedo: false };
interface Call { method: string; body: Record<string, unknown> | null }

/** The fixture payload with `edit` applied: what the server would answer after a staged edit (or what a test needs shown). */
const payload = (edit?: (p: GbcEncounterEditorPayload) => void): GbcEncounterEditorPayload => { const p = gbcWildTablesPayload(); edit?.(p); return p; };

/** A scripted hub: GET answers `get()`, each POST answers the next entry of `posts` (status + body). */
function hub(get: () => unknown, posts: { status?: number; body: unknown }[] = []) {
  const calls: Call[] = [];
  const queue = [...posts];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null });
    const answer = method === "GET" ? { status: 200, body: get() } : queue.shift() ?? { status: 500, body: { error: "unscripted POST" } };
    const status = answer.status ?? 200;
    return { ok: status < 400, status, json: async () => answer.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, posts: () => calls.filter(c => c.method === "POST"), gets: () => calls.filter(c => c.method === "GET") };
}

function link(over: Partial<EncounterSessionLink> = {}): EncounterSessionLink {
  return { canUndo: true, canRedo: true, undo: vi.fn(async () => {}), redo: vi.fn(async () => {}), applyFlags: vi.fn(), ...over };
}

async function open(session = link(), onClose = vi.fn()) {
  render(<WildTablesDialog mapName="Route29" fields={gbcWildTablesFields} session={session} onClose={onClose} />);
  await screen.findByRole("button", { name: "Fishing" });
  return { session, onClose };
}
const tab = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const commit = (label: string, value: string) => { const input = screen.getByLabelText(label); fireEvent.change(input, { target: { value } }); fireEvent.keyDown(input, { key: "Enter" }); };
/** Waits until no request is pending (Close is the dialog's own idle signal). */
const idle = () => waitFor(() => expect((screen.getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(false));
const valueOf = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

const FISH = "Fishing group FISHGROUP_SHORE";
const reply = (edit?: (p: GbcEncounterEditorPayload) => void) => ({ body: { ...payload(edit), session: SESSION } });

describe("WildTablesDialog", () => {
  it("shows four tabs and starts on fishing", async () => {
    hub(() => payload());
    await open();
    expect(screen.getAllByRole("button", { name: /^(Fishing|Headbutt|Roamers|Contest)$/ }).map(b => b.textContent)).toEqual(["Fishing", "Headbutt", "Roamers", "Contest"]);
    expect(screen.getByRole("button", { name: "Fishing" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Contest" }).getAttribute("aria-pressed")).toBe("false");
    expect(valueOf(`${FISH} bite chance`)).toBe("50");
    expect(valueOf(`${FISH} Old Rod row 2 species`)).toBe("GOLDEEN");
    expect(valueOf(`${FISH} Old Rod row 1 probability`)).toBe("70");
    expect(screen.queryByLabelText("Bug contest row 1 species")).toBeNull();
  });

  it("shows the used-by lines before any edit, one tab at a time (E9)", async () => {
    const server = hub(() => payload());
    await open();
    expect(screen.getByText("used by 2 maps: Route29, Route30")).toBeTruthy();
    expect(screen.getByText("used by 3 rod rows")).toBeTruthy();
    tab("Headbutt");
    expect(screen.getByText("used by 2 maps")).toBeTruthy();
    expect(screen.getByText("used by 1 maps")).toBeTruthy();
    expect(screen.getByText("shares data with set TREEMON_SET_CITY")).toBeTruthy();
    tab("Roamers");
    expect(screen.getByText("also a jump target of 1 rows")).toBeTruthy();
    // Text only: no request was made for any of it.
    expect(server.calls).toHaveLength(1);
  });

  it("a rod row that reads a time group offers no species editor of its own, only the day / nite editors", async () => {
    hub(() => payload());
    await open();
    expect(screen.queryByLabelText(`${FISH} Good Rod row 2 species`)).toBeNull();
    expect(screen.queryByLabelText(`${FISH} Good Rod row 2 level`)).toBeNull();
    expect(screen.getByText("time group 2 (day / nite below)")).toBeTruthy();
    expect(valueOf(`${FISH} time group 2 day species`)).toBe("KRABBY");
    expect(valueOf(`${FISH} time group 2 night level`)).toBe("22");
    // The row still has its probability.
    expect(valueOf(`${FISH} Good Rod row 2 probability`)).toBe("40");
  });

  it("warns when a rod's probabilities do not sum to 100, and says nothing when they do", async () => {
    hub(() => payload(p => { p.fishing!.rods[0]!.rows[1]!.percent = 20; }));
    await open();
    expect(screen.getByText("sum of probabilities: 90 (does not sum to 100)")).toBeTruthy();
    expect(screen.getAllByText("sum of probabilities: 100")).toHaveLength(2);
  });

  it("shows the swarm fishing group under its own heading", async () => {
    hub(() => payload(p => { p.swarmFishing = { ...p.fishing!, groupName: "FISHGROUP_SWARM", groupIndex: 4 }; p.sharing.swarmFishGroup = { name: "FISHGROUP_SWARM", usedBy: ["Route31"] }; }));
    await open();
    expect(screen.getByRole("heading", { name: "Swarm fishing group FISHGROUP_SWARM" })).toBeTruthy();
    expect(screen.getByText("used by 1 maps: Route31")).toBeTruthy();
    expect(valueOf("Swarm fishing group FISHGROUP_SWARM bite chance")).toBe("50");
  });

  it("a probability edit posts the whole array in row order and shows the reply's staged values, not its own", async () => {
    // The server answers 75/25: not the 80/20 the body carried.
    const server = hub(() => payload(), [reply(p => { p.fishing!.rods[0]!.rows[0]!.percent = 75; p.fishing!.rods[0]!.rows[1]!.percent = 25; p.pending = ["data/wild/fish.asm"]; })]);
    const { session } = await open();
    commit(`${FISH} Old Rod row 1 probability`, "80");
    await waitFor(() => expect(valueOf(`${FISH} Old Rod row 1 probability`)).toBe("75"));
    expect(server.posts()).toHaveLength(1);
    expect(server.posts()[0]!.body).toEqual({ op: "fishRod", groupIndex: 1, rod: "old", probabilities: [80, 20] });
    expect(screen.getByText("25%")).toBeTruthy();
    expect(screen.getByText("unsaved encounter edits")).toBeTruthy();
    expect(session.applyFlags).toHaveBeenCalledWith(SESSION);
  });

  it("posts species, level, bite chance and the day / nite editors as their own ops", async () => {
    const server = hub(() => payload(), [reply(), reply(), reply(), reply(), reply()]);
    await open();
    commit(`${FISH} Super Rod row 2 species`, "KRABBY");
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    await idle();
    commit(`${FISH} Super Rod row 2 level`, "25");
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    await idle();
    commit(`${FISH} bite chance`, "40");
    await waitFor(() => expect(server.posts()).toHaveLength(3));
    await idle();
    commit(`${FISH} time group 2 day species`, "GOLDEEN");
    await waitFor(() => expect(server.posts()).toHaveLength(4));
    await idle();
    commit(`${FISH} time group 2 night level`, "30");
    await waitFor(() => expect(server.posts()).toHaveLength(5));
    expect(server.posts().map(c => c.body)).toEqual([
      { op: "fishRod", groupIndex: 1, rod: "super", slots: [{ index: 1, species: "KRABBY" }] },
      { op: "fishRod", groupIndex: 1, rod: "super", slots: [{ index: 1, level: 25 }] },
      { op: "fishChance", groupIndex: 1, percent: 40 },
      { op: "fishTime", index: 2, day: { species: "GOLDEEN" } },
      { op: "fishTime", index: 2, nite: { level: 30 } },
    ]);
  });

  it("a refused fishTime species offers the closest matches; a click retries and the field shows the staged value", async () => {
    const refused = { status: 400, body: { error: "unknown species GOLDUC", code: "UNKNOWN_SPECIES", closest: ["PSYDUCK", "GOLDUCK"] } };
    const server = hub(() => payload(), [refused, reply(p => { p.fishing!.timeGroups[0]!.day.species = "PSYDUCK"; })]);
    await open();
    commit(`${FISH} time group 2 day species`, "GOLDUC");
    await screen.findByText("unknown species GOLDUC");
    await idle();
    // The refused text is not left in the field.
    await waitFor(() => expect(valueOf(`${FISH} time group 2 day species`)).toBe("KRABBY"));
    fireEvent.click(screen.getByRole("button", { name: "PSYDUCK" }));
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    expect(server.posts()[1]!.body).toEqual({ op: "fishTime", index: 2, day: { species: "PSYDUCK" } });
    await waitFor(() => expect(valueOf(`${FISH} time group 2 day species`)).toBe("PSYDUCK"));
    await waitFor(() => expect(screen.queryByText("unknown species GOLDUC")).toBeNull());
  });

  it("a refused rod species retries with the same slot and the picked value", async () => {
    const refused = { status: 400, body: { error: "unknown species MAGIKAR", code: "UNKNOWN_SPECIES", closest: ["MAGIKARP"] } };
    const server = hub(() => payload(), [refused, reply(p => { p.fishing!.rods[0]!.rows[0]!.species = "MAGIKARP"; p.fishing!.rods[0]!.rows[0]!.level = 7; })]);
    await open();
    commit(`${FISH} Old Rod row 1 species`, "MAGIKAR");
    const pickBtn = await screen.findByRole("button", { name: "MAGIKARP" });
    await idle();
    fireEvent.click(pickBtn);
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    expect(server.posts()[1]!.body).toEqual({ op: "fishRod", groupIndex: 1, rod: "old", slots: [{ index: 0, species: "MAGIKARP" }] });
    await waitFor(() => expect(valueOf(`${FISH} Old Rod row 1 level`)).toBe("7"));
  });

  it("headbutt: shows both sets, posts treemonMap for a changed set and treemonList for the rows", async () => {
    const server = hub(() => payload(), [
      reply(p => { p.treemon.rock!.setConst = "TREEMON_SET_CANYON"; }),
      reply(p => { p.treemon.tree!.common[0]!.percent = 55; p.treemon.tree!.common[2]!.percent = 15; }),
      reply(p => { p.treemon.tree!.rare![1]!.species = "PINECO"; }),
    ]);
    await open();
    tab("Headbutt");
    const treeSet = screen.getByLabelText("Headbutt set TREEMON_SET_CANYON set") as HTMLInputElement;
    const datalist = document.getElementById(treeSet.getAttribute("list")!)!;
    expect([...datalist.querySelectorAll("option")].map(o => o.getAttribute("value"))).toEqual(["TREEMON_SET_CANYON", "TREEMON_SET_ROCK"]);
    commit("Rock Smash set TREEMON_SET_ROCK set", "TREEMON_SET_CANYON");
    await waitFor(() => expect(screen.getByLabelText("Rock Smash set TREEMON_SET_CANYON set")).toBeTruthy());
    await idle();
    commit("Headbutt set TREEMON_SET_CANYON Common row 1 percent", "60");
    // The server staged 55, not the 60 that was sent, and the last row 15, not 10.
    await waitFor(() => expect(valueOf("Headbutt set TREEMON_SET_CANYON Common row 1 percent")).toBe("55"));
    expect(screen.getByText("15%")).toBeTruthy();
    await idle();
    commit("Headbutt set TREEMON_SET_CANYON Rare row 2 species", "PINECO");
    await waitFor(() => expect(server.posts()).toHaveLength(3));
    expect(server.posts().map(c => c.body)).toEqual([
      { op: "treemonMap", table: "rock", setConst: "TREEMON_SET_CANYON" },
      { op: "treemonList", setIndex: 2, list: "common", percents: [60, 30, 10] },
      { op: "treemonList", setIndex: 2, list: "rare", rows: [{ index: 1, species: "PINECO" }] },
    ]);
  });

  it("an empty set draft is not sent and the first control gets focus even when Undo is disabled", async () => {
    const server = hub(() => payload(), []);
    await open(link({ canUndo: false, canRedo: false }));
    expect(document.activeElement).not.toBe(document.body);
    expect((document.activeElement as HTMLElement).closest('[aria-modal="true"]')).toBeTruthy();
    tab("Headbutt");
    commit("Headbutt set TREEMON_SET_CANYON set", "  ");
    expect(screen.getByText("set must not be empty")).toBeTruthy();
    expect(server.posts()).toHaveLength(0);
  });
  it("a set that yields no Pokemon says so and has no row editors", async () => {
    hub(() => payload(p => { p.treemon.tree!.yieldsNothing = true; }));
    await open();
    tab("Headbutt");
    expect(screen.getByText("this set yields no Pokemon")).toBeTruthy();
    expect(screen.queryByLabelText("Headbutt set TREEMON_SET_CANYON Common row 1 species")).toBeNull();
    // The other set still has its rows.
    expect(valueOf("Rock Smash set TREEMON_SET_ROCK Common row 1 species")).toBe("KRABBY");
  });

  it("roamers: the start map is read-only text, a jump posts startMap, jumpIndex and mapId, and a refused map retries with the closest match", async () => {
    const refused = { status: 400, body: { error: "ROUTE_3 is not a map", code: "BAD_ROAM_TARGET", closest: ["ROUTE_32", "ROUTE_33"] } };
    const server = hub(() => payload(), [refused, reply(p => { p.roam.rows[0]!.jumps[1] = "ROUTE_32"; })]);
    await open();
    tab("Roamers");
    expect(screen.getByText("Start map: ROUTE_29 (read-only)")).toBeTruthy();
    expect(screen.queryByLabelText("Roamers from ROUTE_29 start map")).toBeNull();
    expect(valueOf("Roamers from ROUTE_29 jump 2")).toBe("ROUTE_31");
    commit("Roamers from ROUTE_29 jump 2", "ROUTE_3");
    await screen.findByText("ROUTE_3 is not a map");
    await idle();
    expect(valueOf("Roamers from ROUTE_29 jump 2")).toBe("ROUTE_31");
    fireEvent.click(screen.getByRole("button", { name: "ROUTE_32" }));
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    expect(server.posts().map(c => c.body)).toEqual([
      { op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_3" },
      { op: "roam", startMap: "ROUTE_29", jumpIndex: 1, mapId: "ROUTE_32" },
    ]);
    await waitFor(() => expect(valueOf("Roamers from ROUTE_29 jump 2")).toBe("ROUTE_32"));
  });

  it("contest: percents drop the catch-all row, and species / level edits post as rows", async () => {
    const server = hub(() => payload(), [
      reply(p => { p.contest.rows[0]!.percent = 45; p.contest.rows[2]!.percent = 20; }),
      reply(), reply(), reply(),
    ]);
    await open();
    tab("Contest");
    expect(screen.getByText("catch-all")).toBeTruthy();
    commit("Bug contest row 1 percent", "50");
    await waitFor(() => expect(valueOf("Bug contest row 1 percent")).toBe("45"));
    await idle();
    commit("Bug contest row 2 species", "BUTTERFREE");
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    await idle();
    commit("Bug contest row 4 min level", "11");
    await waitFor(() => expect(server.posts()).toHaveLength(3));
    await idle();
    commit("Bug contest row 1 max level", "13");
    await waitFor(() => expect(server.posts()).toHaveLength(4));
    expect(server.posts().map(c => c.body)).toEqual([
      { op: "contest", percents: [50, 35, 15] },
      { op: "contest", rows: [{ index: 1, species: "BUTTERFREE" }] },
      { op: "contest", rows: [{ index: 3, minLevel: 11 }] },
      { op: "contest", rows: [{ index: 0, maxLevel: 13 }] },
    ]);
    // The catch-all row has no percent editor.
    expect(screen.queryByLabelText("Bug contest row 4 percent")).toBeNull();
  });

  it("never sends an empty or non-numeric draft or an empty species, and says why", async () => {
    const server = hub(() => payload(), [reply()]);
    await open();
    commit(`${FISH} Old Rod row 1 probability`, "");
    expect(await screen.findByText("probability must be a number")).toBeTruthy();
    commit(`${FISH} Old Rod row 1 level`, "");
    expect(await screen.findByText("level must be a number")).toBeTruthy();
    commit(`${FISH} bite chance`, "");
    expect(await screen.findByText("chance must be a number")).toBeTruthy();
    commit(`${FISH} Old Rod row 1 species`, "  ");
    expect(await screen.findByText("species must not be empty")).toBeTruthy();
    tab("Roamers");
    commit("Roamers from ROUTE_29 jump 1", "");
    expect(await screen.findByText("map must not be empty")).toBeTruthy();
    expect(server.posts()).toHaveLength(0);
    // A real value still sends.
    tab("Fishing");
    commit(`${FISH} bite chance`, "35");
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    expect(server.posts()[0]!.body).toEqual({ op: "fishChance", groupIndex: 1, percent: 35 });
  });

  it("shows a 409 ownership refusal verbatim, restores the field and leaves the flags alone", async () => {
    const text = "Route30 holds unsaved edits to data/wild/fish.asm; save or discard them there first.";
    const server = hub(() => payload(), [{ status: 409, body: { error: text, code: "FILE_OWNED_BY_OTHER_MAP" } }]);
    const { session } = await open();
    commit(`${FISH} bite chance`, "10");
    expect((await screen.findByRole("alert")).textContent).toContain(text);
    await waitFor(() => expect(valueOf(`${FISH} bite chance`)).toBe("50"));
    expect(session.applyFlags).not.toHaveBeenCalled();
    // The refusal re-read the staged payload.
    await waitFor(() => expect(server.gets()).toHaveLength(2));
  });

  it("a 400 without closest matches shows the text and no match buttons", async () => {
    hub(() => payload(), [{ status: 400, body: { error: "Probabilities must be 2 non-negative integers summing to 100", code: "BAD_RATE", closest: [] } }]);
    await open();
    commit(`${FISH} Old Rod row 1 probability`, "120");
    expect(await screen.findByText("Probabilities must be 2 non-negative integers summing to 100")).toBeTruthy();
    expect(screen.queryByText("Closest matches:")).toBeNull();
  });

  it("holds every control and the dialog open while a request is pending, then applies the late flags", async () => {
    let resolvePost: (response: Response) => void = () => {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "POST") return new Promise<Response>(resolve => { resolvePost = resolve; });
      return { ok: true, status: 200, json: async () => payload() } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const { session, onClose } = await open();
    commit(`${FISH} Old Rod row 1 probability`, "80");
    await waitFor(() => expect((screen.getByLabelText(`${FISH} bite chance`) as HTMLInputElement).disabled).toBe(true));
    // Escape, the backdrop and Close wait for the reply; every control is out of action.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.mouseDown(document.querySelector(".add-event-dialog__backdrop")!);
    expect(onClose).not.toHaveBeenCalled();
    for (const name of ["Headbutt", "Roamers", "Contest", "Undo", "Redo"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    // A keyboard undo during the request does nothing either.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "z", ctrlKey: true });
    expect(session.undo).not.toHaveBeenCalled();
    await act(async () => { resolvePost({ ok: true, status: 200, json: async () => ({ ...payload(p => { p.pending = ["data/wild/fish.asm"]; }), session: SESSION }) } as Response); });
    await waitFor(() => expect(session.applyFlags).toHaveBeenCalledWith(SESSION));
    await waitFor(() => expect((screen.getByLabelText(`${FISH} bite chance`) as HTMLInputElement).disabled).toBe(false));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("on a network failure shows the error, restores the shown value and re-reads the payload", async () => {
    let gets = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "GET") { gets += 1; return { ok: true, status: 200, json: async () => payload() } as Response; }
      throw new TypeError("the network dropped");
    });
    vi.stubGlobal("fetch", fetchMock);
    await open();
    expect(gets).toBe(1);
    commit(`${FISH} bite chance`, "10");
    expect((await screen.findByRole("alert")).textContent).toContain("the network dropped");
    await waitFor(() => expect(valueOf(`${FISH} bite chance`)).toBe("50"));
    await waitFor(() => expect(gets).toBe(2));
  });

  it("undoes and redoes from the keyboard and the buttons, but leaves native undo to text and number inputs", async () => {
    let chance = 50;
    hub(() => payload(p => { p.fishing!.chance = { raw: `${chance} percent`, resolved: 128, percent: chance }; }));
    const session = link({ undo: vi.fn(async () => { chance = 20; }), redo: vi.fn(async () => { chance = 50; }) });
    await open(session);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true });
    await waitFor(() => expect(valueOf(`${FISH} bite chance`)).toBe("20"));
    await idle();
    expect(session.undo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: "y", metaKey: true });
    await waitFor(() => expect(valueOf(`${FISH} bite chance`)).toBe("50"));
    await idle();
    expect(session.redo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(session.redo).toHaveBeenCalledTimes(2));
    await idle();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
    await waitFor(() => expect(valueOf(`${FISH} bite chance`)).toBe("20"));
    expect(session.undo).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByLabelText(`${FISH} bite chance`), { key: "z", ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText(`${FISH} Old Rod row 1 species`), { key: "z", ctrlKey: true });
    expect(session.undo).toHaveBeenCalledTimes(2);
  });

  it("an unavailable payload shows the defects and disables every field", async () => {
    hub(() => payload(p => {
      p.unavailable = true;
      p.defects = [{ file: "data/wild/fish.asm", message: "row count is 20, expected 21", kind: "build", fix: "restore the file" }];
    }));
    await open();
    expect(screen.getByText("data/wild/fish.asm: row count is 20, expected 21")).toBeTruthy();
    expect((screen.getByLabelText(`${FISH} bite chance`) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(`${FISH} Old Rod row 1 species`) as HTMLInputElement).disabled).toBe(true);
  });

  it("says so when the map has none of these tables", async () => {
    hub(() => payload(p => { p.fishing = null; p.treemon = { tree: null, rock: null }; p.roam = { rows: [] }; p.contest = { rows: [] }; }));
    render(<WildTablesDialog mapName="Route29" fields={gbcWildTablesFields} session={link()} onClose={vi.fn()} />);
    expect(await screen.findByText("This map has no fishing, headbutt, roamer or contest tables.")).toBeTruthy();
  });

  it("Escape closes an idle dialog", async () => {
    hub(() => payload());
    const { onClose } = await open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
