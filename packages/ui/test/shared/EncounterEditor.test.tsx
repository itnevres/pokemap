import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EncounterEditor } from "../../src/shared/EncounterEditor.js";
import type { EncounterFields, EncounterSessionLink } from "../../src/shared/encounterModel.js";
import { gbaEncounterFields } from "../../src/gba/encounterFields.js";
import { gbcEncounterFields } from "../../src/gbc/encounterFields.js";
import { gbaPayload, gbaSingleVariant, gbcPayload } from "./encounterFixtures.js";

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
    const server = hub(() => gbaPayload(), [refused, { body: { ...gbaPayload({ species0: "SPECIES_ZIGZAGOON" }), session: SESSION } }]);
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
    const server = hub(() => gbaPayload(), [{ body: { ...gbaPayload(), session: SESSION } }]);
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
});
