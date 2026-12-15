import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EncounterEditor } from "../../src/shared/EncounterEditor.js";
import type { EncounterFields, EncounterSessionLink } from "../../src/shared/encounterModel.js";
import { gbaEncounterFields } from "../../src/gba/encounterFields.js";
import { gbcEncounterFields } from "../../src/gbc/encounterFields.js";
import { gbaNightWithWater, gbaPayload, gbaSingleVariant, gbcPayload } from "./encounterFixtures.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SESSION = { isDirty: true, canUndo: true, canRedo: false };
interface Call { method: string; body: Record<string, unknown> | null }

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
  return { calls, posts: () => calls.filter(c => c.method === "POST") };
}

function link(over: Partial<EncounterSessionLink> = {}): EncounterSessionLink {
  return { canUndo: true, canRedo: true, undo: vi.fn(async () => {}), redo: vi.fn(async () => {}), applyFlags: vi.fn(), ...over };
}

function open(fields: EncounterFields, session = link(), onClose = vi.fn()) {
  render(<EncounterEditor mapName="Route101" fields={fields} session={session} onClose={onClose} />);
  return { session, onClose };
}
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const commit = (label: string, value: string) => { const input = screen.getByLabelText(label); fireEvent.change(input, { target: { value } }); fireEvent.keyDown(input, { key: "Enter" }); };

describe("EncounterEditor", () => {
  it("selects no variant until the user picks one when there are several (E6)", async () => {
    hub(() => gbaPayload());
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    expect((screen.getByLabelText("Encounter variant") as HTMLSelectElement).value).toBe("");
    expect(screen.queryByLabelText(/slot 1 species/)).toBeNull();
    pick("Encounter variant", "gRoute101");
    expect((await screen.findByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON");
  });

  it("preselects a map's only variant", async () => {
    hub(() => gbaSingleVariant());
    open(gbaEncounterFields);
    expect(await screen.findByLabelText("Land (grass) slot 1 species")).toBeTruthy();
  });

  it("shows the unreachable mark, rod boundaries and per-rod percent wording from the payload", async () => {
    hub(() => gbaPayload());
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    await screen.findByText("Old Rod (slots 1 to 2)");
    expect(screen.getByText("Good Rod (slots 3 to 5)")).toBeTruthy();
    expect(screen.getByText("Super Rod (slots 6 to 10)")).toBeTruthy();
    expect(screen.getByText("70% of Old Rod")).toBeTruthy();
    expect(screen.getAllByText("unreachable (no weight)")).toHaveLength(1);
    pick("Encounter variant", "gRoute101_Night");
    await screen.findByLabelText("Land (grass) slot 2 species");
    expect(screen.queryByText("unreachable (no weight)")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("posts one op per committed field and renders the server's staged percent, not its own", async () => {
    const server = hub(() => gbaPayload(), [{ body: { ...gbaPayload({ zigzagoonPercent: 55, pending: true }), session: SESSION } }]);
    const { session } = open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    commit("Land (grass) slot 2 min level", "4");
    await screen.findByText("55%");
    expect(server.posts()).toHaveLength(1);
    expect(server.posts()[0]!.body).toEqual({ op: "slot", baseLabel: "gRoute101", method: "land_mons", slot: 1, field: "min_level", value: 4 });
    expect(screen.getByText("unsaved encounter edits")).toBeTruthy();
    expect(session.applyFlags).toHaveBeenCalledWith(SESSION);
  });

  it("a refused species shows the server text, offers the closest matches, and a click retries with that match", async () => {
    const refused = { status: 400, body: { error: "Route101: unknown species SPECIES_ZIGZAGOO", code: "UNKNOWN_SPECIES", closest: ["SPECIES_ZIGZAGOON", "SPECIES_ZIGZAG"] } };
    const server = hub(() => gbaPayload(), [refused, { body: { ...gbaPayload({ species0: "SPECIES_ZIGZAG" }), session: SESSION } }]);
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    commit("Land (grass) slot 1 species", "SPECIES_ZIGZAGOO");
    await screen.findByText("Route101: unknown species SPECIES_ZIGZAGOO");
    // The refused text is not left in the field: it shows the staged value again.
    expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON");
    fireEvent.click(screen.getByRole("button", { name: "SPECIES_ZIGZAG" }));
    await waitFor(() => expect(server.posts()).toHaveLength(2));
    expect(server.posts()[1]!.body).toEqual({ op: "slot", baseLabel: "gRoute101", method: "land_mons", slot: 0, field: "species", value: "SPECIES_ZIGZAG" });
    // The retry's reply stages the picked species: the field shows it.
    await waitFor(() => expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAG"));
    await waitFor(() => expect(screen.queryByText(/unknown species/)).toBeNull());
  });

  it("shows a 409 ownership refusal verbatim and keeps the staged values and flags", async () => {
    const text = "Route102 holds unsaved edits to data/maps/wild_encounters.json; save or discard them there first.";
    hub(() => gbaPayload(), [{ status: 409, body: { error: text, code: "FILE_OWNED_BY_OTHER_MAP" } }]);
    const { session } = open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    commit("Land (grass) slot 1 max level", "30");
    expect((await screen.findByRole("alert")).textContent).toContain(text);
    expect((screen.getByLabelText("Land (grass) slot 1 max level") as HTMLInputElement).value).toBe("3");
    expect(session.applyFlags).not.toHaveBeenCalled();
  });

  it("adds a missing method through a form built from the addable list", async () => {
    const server = hub(() => gbaPayload(), [{ body: { ...gbaNightWithWater(), session: SESSION } }]);
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101_Night");
    pick("Method to add", "water_mons");
    fireEvent.change(await screen.findByLabelText("New method rate"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("New method species"), { target: { value: "SPECIES_WURMPLE" } });
    fireEvent.change(screen.getByLabelText("New method level"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Add method" }));
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    expect(server.posts()[0]!.body).toEqual({ op: "addMethod", baseLabel: "gRoute101_Night", method: "water_mons", rate: 4, species: "SPECIES_WURMPLE", level: 12 });
    // The reply's payload has the method: it now shows as an editable table.
    expect((await screen.findByLabelText("Surf slot 1 species") as HTMLInputElement).value).toBe("SPECIES_WURMPLE");
  });

  it("re-reads the staged tables after Undo", async () => {
    let species = "SPECIES_ZIGZAGOON";
    hub(() => gbaPayload({ species0: species }));
    const session = link({ undo: vi.fn(async () => { species = "SPECIES_WURMPLE"; }) });
    open(gbaEncounterFields, session);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    expect((await screen.findByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
    await waitFor(() => expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_WURMPLE"));
  });

  it("closes on Escape", async () => {
    hub(() => gbaPayload());
    const { onClose } = open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("GBC: time tabs show one time of day at a time and edit through the table's own body", async () => {
    const server = hub(() => gbcPayload(), [{ body: { ...gbcPayload(), session: SESSION } }]);
    open(gbcEncounterFields);
    await screen.findByLabelText("Encounter variant");
    expect(screen.queryByRole("group", { name: "Time of day" })).toBeNull();
    pick("Encounter variant", "data/wild/johto_grass.asm:ROUTE_29");
    await screen.findByRole("group", { name: "Time of day" });
    expect((screen.getByLabelText("grass, Morning slot 1 species") as HTMLInputElement).value).toBe("PIDGEY");
    expect(screen.queryByLabelText("grass, Night slot 1 species")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Night" }));
    expect((screen.getByLabelText("grass, Night slot 1 species") as HTMLInputElement).value).toBe("HOOTHOOT");
    commit("grass, Night slot 2 level", "9");
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    expect(server.posts()[0]!.body).toMatchObject({ op: "slot", kind: "grass", time: "nite", slot: 1, level: 9 });
  });

  it("GBC: an unavailable payload shows the defects and disables every field, even if tables were sent", async () => {
    hub(() => gbcPayload({ unavailable: true }));
    open(gbcEncounterFields);
    await screen.findByText(/row count is 20/);
    pick("Encounter variant", "data/wild/johto_water.asm:ROUTE_29");
    expect((await screen.findByLabelText("water slot 1 species") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("water rate") as HTMLInputElement).disabled).toBe(true);
  });

  it("keeps the dialog open while a POST is pending and applies the late session flags (S1)", async () => {
    let resolvePost: (response: Response) => void = () => {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "POST") return new Promise<Response>(resolve => { resolvePost = resolve; });
      return { ok: true, status: 200, json: async () => gbaPayload() } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const { session, onClose } = open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    commit("Land (grass) slot 2 min level", "4");
    // The POST is in flight: Escape, the backdrop and Close all wait for it to settle.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.querySelector(".add-event-dialog__backdrop")!);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { resolvePost({ ok: true, status: 200, json: async () => ({ ...gbaPayload({ pending: true }), session: SESSION }) } as Response); });
    await waitFor(() => expect(session.applyFlags).toHaveBeenCalledWith(SESSION));
    // Settled: Escape closes after all.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("refuses an empty or non-numeric rate or level draft without sending it (S2)", async () => {
    const server = hub(() => gbaPayload(), [{ body: { ...gbaPayload(), session: SESSION } }]);
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    commit("Land (grass) rate", "");
    expect(await screen.findByText("rate must be a number")).toBeTruthy();
    expect(server.posts()).toHaveLength(0);
    commit("Land (grass) slot 2 min level", "");
    expect(await screen.findByText("level must be a number")).toBeTruthy();
    expect(server.posts()).toHaveLength(0);
    // A real number still sends, so the staged rate was never clobbered by a 0.
    commit("Land (grass) rate", "35");
    await waitFor(() => expect(server.posts()).toHaveLength(1));
    expect(server.posts()[0]!.body).toEqual({ op: "rate", baseLabel: "gRoute101", method: "land_mons", value: 35 });
  });

  it("offers closest matches for the add-method species; a click fills the form and retries (S3)", async () => {
    let resolveRetry: (response: Response) => void = () => {};
    let posts = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "GET") return { ok: true, status: 200, json: async () => gbaPayload() } as Response;
      posts += 1;
      if (posts === 1) return { ok: false, status: 400, json: async () => ({ error: "unknown species SPECIES_WURMPL", code: "UNKNOWN_SPECIES", closest: ["SPECIES_WURMPLE"] }) } as Response;
      return new Promise<Response>(resolve => { resolveRetry = resolve; });
    });
    vi.stubGlobal("fetch", fetchMock);
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101_Night");
    pick("Method to add", "water_mons");
    fireEvent.change(await screen.findByLabelText("New method rate"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("New method species"), { target: { value: "SPECIES_WURMPL" } });
    fireEvent.change(screen.getByLabelText("New method level"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Add method" }));
    expect(await screen.findByText("unknown species SPECIES_WURMPL")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "SPECIES_WURMPLE" }));
    // The click filled the species and kept rate and level as typed, and retried without a second Add click.
    expect((screen.getByLabelText("New method species") as HTMLInputElement).value).toBe("SPECIES_WURMPLE");
    expect((screen.getByLabelText("New method rate") as HTMLInputElement).value).toBe("4");
    expect((screen.getByLabelText("New method level") as HTMLInputElement).value).toBe("12");
    await act(async () => { resolveRetry({ ok: true, status: 200, json: async () => ({ ...gbaNightWithWater(), session: SESSION }) } as Response); });
    const bodies = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(init!.body as string) as Record<string, unknown>);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual({ op: "addMethod", baseLabel: "gRoute101_Night", method: "water_mons", rate: 4, species: "SPECIES_WURMPLE", level: 12 });
    // The reply's payload has the method, so it shows as an editable table.
    expect((await screen.findByLabelText("Surf slot 1 species") as HTMLInputElement).value).toBe("SPECIES_WURMPLE");
  });

  it("on a network failure shows the error, restores the shown values and re-reads the payload (S4)", async () => {
    let gets = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "GET") {
        gets += 1;
        return { ok: true, status: 200, json: async () => gbaPayload() } as Response;
      }
      throw new TypeError("the network dropped");
    });
    vi.stubGlobal("fetch", fetchMock);
    open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    expect(gets).toBe(1);
    commit("Land (grass) slot 1 species", "SPECIES_WURMPLE");
    expect((await screen.findByRole("alert")).textContent).toContain("the network dropped");
    // Nothing was staged: the field shows the previous species again.
    expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON");
    await waitFor(() => expect(gets).toBe(2)); // the staged payload was re-read
  });

  it("undoes and redoes from the keyboard, but leaves native undo to text inputs (S5)", async () => {
    let species = "SPECIES_ZIGZAGOON";
    hub(() => gbaPayload({ species0: species }));
    const session = link({
      undo: vi.fn(async () => { species = "SPECIES_WURMPLE"; }),
      redo: vi.fn(async () => { species = "SPECIES_ZIGZAGOON"; }),
    });
    open(gbaEncounterFields, session);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true });
    await waitFor(() => expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_WURMPLE"));
    expect(session.undo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: "y", ctrlKey: true });
    await waitFor(() => expect((screen.getByLabelText("Land (grass) slot 1 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON"));
    expect(session.redo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(session.redo).toHaveBeenCalledTimes(2));
    // A text input keeps the browser's own undo: no history call from it.
    fireEvent.keyDown(screen.getByLabelText("Land (grass) slot 1 species"), { key: "z", ctrlKey: true });
    expect(session.undo).toHaveBeenCalledTimes(1);
  });

  it("marks the pickers and fields disabled while a request is pending and queues a tab pick until it settles (S6)", async () => {
    let resolvePost: (response: Response) => void = () => {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "GET") return { ok: true, status: 200, json: async () => gbcPayload() } as Response;
      return new Promise<Response>(resolve => { resolvePost = resolve; });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { session } = open(gbcEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "data/wild/johto_grass.asm:ROUTE_29");
    await screen.findByRole("group", { name: "Time of day" });
    commit("grass, Morning slot 2 level", "9");
    // Everything a stray click could hit is out of action while the POST is in flight...
    expect(screen.getByLabelText("Encounter variant").getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Night" }).getAttribute("aria-disabled")).toBe("true");
    expect((screen.getByLabelText("grass, Morning rate") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("grass, Morning slot 2 level") as HTMLInputElement).disabled).toBe(true);
    // ...and the tab click is not lost: it applies once the request settles.
    fireEvent.click(screen.getByRole("button", { name: "Night" }));
    await act(async () => { resolvePost({ ok: true, status: 200, json: async () => ({ ...gbcPayload(), session: SESSION }) } as Response); });
    expect((screen.getByLabelText("grass, Night slot 1 species") as HTMLInputElement).value).toBe("HOOTHOOT");
    expect(screen.queryByLabelText("grass, Morning slot 1 species")).toBeNull();
    expect(session.applyFlags).toHaveBeenCalledWith(SESSION);
  });

  it("row 3i: the GBA editor shows no wild-tables button, the GBC editor does and the button opens the dialog", async () => {
    hub(() => gbaPayload());
    render(<EncounterEditor mapName="Route101" fields={gbaEncounterFields} session={link()} onClose={vi.fn()} />);
    await screen.findByLabelText("Encounter variant");
    expect(screen.queryByRole("button", { name: "More wild tables..." })).toBeNull();
    cleanup();
    hub(() => gbcPayload());
    const onOpenWildTables = vi.fn();
    render(<EncounterEditor mapName="Route29" fields={gbcEncounterFields} session={link()} onClose={vi.fn()} onOpenWildTables={onOpenWildTables} />);
    await screen.findByLabelText("Encounter variant");
    fireEvent.click(screen.getByRole("button", { name: "More wild tables..." }));
    expect(onOpenWildTables).toHaveBeenCalledTimes(1);
  });

  it("applies a variant picked while a request is pending once it settles (S6)", async () => {
    let resolvePost: (response: Response) => void = () => {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
      if ((init?.method ?? "GET") === "GET") return { ok: true, status: 200, json: async () => gbaPayload() } as Response;
      return new Promise<Response>(resolve => { resolvePost = resolve; });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { session } = open(gbaEncounterFields);
    await screen.findByLabelText("Encounter variant");
    pick("Encounter variant", "gRoute101");
    await screen.findByLabelText("Land (grass) slot 1 species");
    commit("Land (grass) slot 1 species", "SPECIES_POOCHYENA");
    pick("Encounter variant", "gRoute101_Night"); // while the POST is in flight
    await act(async () => { resolvePost({ ok: true, status: 200, json: async () => ({ ...gbaPayload({ pending: true }), session: SESSION }) } as Response); });
    // The queued pick applied after the reply: the night variant is shown.
    await waitFor(() => expect((screen.getByLabelText("Encounter variant") as HTMLSelectElement).value).toBe("gRoute101_Night"));
    await waitFor(() => expect(screen.queryByLabelText("Land (grass) slot 3 species")).toBeNull());
    expect((screen.getByLabelText("Land (grass) slot 2 species") as HTMLInputElement).value).toBe("SPECIES_ZIGZAGOON");
    expect(session.applyFlags).toHaveBeenCalledWith(SESSION);
  });
});
