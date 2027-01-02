import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent,render, screen, waitFor } from "@testing-library/react";
import { Root } from "../../src/Root.js";
import { CreateMapDialog, type CreateMapSpec } from "../../src/shared/CreateMapDialog.js";
import type { EdgeSide } from "../../src/canvas/EdgeGhost.js";
import { gbaCreateMap } from "../../src/gba/createMapFields.js";
import { gbcCreateMap } from "../../src/gbc/createMapFields.js";
import { restoreViewport, stubViewport } from "../viewport.js";

const base = { groups: ["gTowns", "gRoutes"], group: "gTowns", maps: ["Town", "Gate"], size: { width: 10, height: 9 } };
const gbaOptions = {
  ...base, primaryTilesets: ["P1"], secondaryTilesets: ["S1", "S2"], primary: "P1", secondary: "S1",
  layoutVersions: ["emerald", "frlg"], header: { music: "MUS_A", allow_running: true }, headerOptions: { music: ["MUS_A", "MUS_B"] },
};
const gbcOptions = {
  ...base, tilesets: ["T1", "T2"], tileset: "T1",
  header: { environment: "TOWN", landmark: "L", music: "M", phoneFlag: "F", palette: "PAL", fishGroup: "G", border: 5 },
  headerOptions: { environment: ["TOWN", "ROUTE"], landmark: ["L"], music: ["M"], phoneFlag: ["F"], palette: ["PAL"], fishGroup: ["G"] },
};

const reply = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const plan = { files: [{ path: "data/new.blk", status: "new" }, { path: "data/maps.asm", status: "modified", diff: "+x" }], warnings: ["ONE_WAY"], refusals: [], fingerprint: "fp" };

function server(options: object, answers: { plan?: [unknown, number?]; commit?: [unknown, number?] } = {}) {
  const posted: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (init) posted.push({ url, body: JSON.parse(String(init.body)) });
    if (url.startsWith("/api/map-create/options")) return reply(url.endsWith("Gate") ? { ...options, size: { width: 4, height: 3 } } : options);
    if (url === "/api/map-create/plan") return reply(...(answers.plan ?? [plan]));
    if (url === "/api/map-create/commit") return reply(...(answers.commit ?? [{ ok: true, files: ["data/new.blk"] }]));
    if (url === "/api/map/Town") return reply({ map: { connections: [{ direction: "north" }] } });
    return Promise.reject(new Error(`unexpected ${url}`));
  }));
  return posted;
}

const onCreated = vi.fn();
const onClose = vi.fn();
function Harness({ spec }: { spec: CreateMapSpec }) {
  const [side, setSide] = useState<EdgeSide | "">("");
  const [offset, setOffset] = useState("0");
  return <CreateMapDialog spec={spec} map="Town" side={side} offset={offset} onSide={setSide} onOffset={setOffset}
    onSize={() => {}} onClose={onClose} onCreated={onCreated} />;
}

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const options = (label: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.value).filter(Boolean);
async function open(spec: CreateMapSpec) {
  render(<Harness spec={spec} />);
  await screen.findByLabelText("Name");
}
async function reviewed() {
  fireEvent.click(button("Review files"));
  await screen.findByText(/data\/maps\.asm/, { selector: "span" });
}
async function gbaReady() {
  await open(gbaCreateMap);
  change("Name", "NewTown");
  change("layout_version", "emerald");
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); onCreated.mockReset(); onClose.mockReset(); });

describe("CreateMapDialog", () => {
  it("GBA: shows its spec's fields, with layout_version empty and blocking", async () => {
    server(gbaOptions);
    await open(gbaCreateMap);
    for (const label of ["Side", "Offset", "Name", "Map constant", "Layout constant", "Group", "Contents", "Width", "Height",
      "Primary tileset", "Secondary tileset", "Music", "Allow running"]) screen.getByLabelText(label);
    expect(screen.queryByLabelText("Environment")).toBeNull();
    change("Name", "NewTown2F");
    expect((screen.getByLabelText("Map constant") as HTMLInputElement).value).toBe("MAP_NEW_TOWN2F");
    expect((screen.getByLabelText("layout_version") as HTMLSelectElement).value).toBe("");
    expect(button("Review files").disabled).toBe(true);
    expect(button("Create map").disabled).toBe(true);
    change("layout_version", "frlg");
    expect(button("Review files").disabled).toBe(false);
    expect(button("Create map").disabled).toBe(true); // not reviewed yet
  });

  it("GBA: a project with no layout versions has no such field", async () => {
    server({ ...gbaOptions, layoutVersions: [] });
    await open(gbaCreateMap);
    change("Name", "NewTown");
    expect(screen.queryByLabelText("layout_version")).toBeNull();
    expect(button("Review files").disabled).toBe(false);
  });

  it("GBA: sends the exact blank form, then commits the reviewed form and fingerprint", async () => {
    const posted = server(gbaOptions);
    await gbaReady();
    change("Side", "left");
    change("Offset", "-3");
    change("Music", "MUS_B");
    change("Allow running", "false");
    await reviewed();
    screen.getByText("Warning: ONE_WAY");
    screen.getByText("new: data/new.blk");
    const form = {
      name: "NewTown", mapId: "MAP_NEW_TOWN", layoutId: "LAYOUT_NEW_TOWN", group: "gTowns",
      source: { kind: "blank", width: 10, height: 9, primary: "P1", secondary: "S1" }, layoutVersion: "emerald",
      header: { music: "MUS_B", allow_running: false }, connection: { neighbour: "Town", direction: "left", offset: -3 },
    };
    expect(posted.at(-1)!.body).toEqual(form);
    fireEvent.click(button("Create map"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ files: ["data/new.blk"] }));
    expect(posted.at(-1)).toEqual({ url: "/api/map-create/commit", body: { form, fingerprint: "fp" } });
  });

  it("GBA: a copy locks the size and sends no size or tileset", async () => {
    const posted = server(gbaOptions);
    await gbaReady();
    change("Contents", "copy");
    change("Copy from", "Gate");
    await waitFor(() => expect((screen.getByLabelText("Width") as HTMLInputElement).value).toBe("4"));
    expect((screen.getByLabelText("Width") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByLabelText("Primary tileset")).toBeNull();
    await reviewed();
    expect(posted.at(-1)!.body.source).toEqual({ kind: "copy", fromMap: "Gate" });
  });

  it("GBC: offers only free sides and sends the exact blank and copy forms", async () => {
    const posted = server(gbcOptions);
    await open(gbcCreateMap);
    await waitFor(() => expect((screen.getByLabelText("Side") as HTMLSelectElement).value).toBe("down"));
    expect(options("Side")).toEqual(["down", "left", "right"]);
    expect(screen.queryByLabelText("layout_version")).toBeNull();
    change("Name", "NewRoute48");
    change("Offset", "2");
    change("Border block", "7");
    await reviewed();
    const form = {
      name: "NewRoute48", mapConst: "NEW_ROUTE_48", group: "gTowns",
      source: { kind: "blank", width: 10, height: 9, tileset: "T1" }, header: { border: 7 },
      connection: { neighbour: "Town", direction: "south", offset: 2 },
    };
    expect(posted.at(-1)!.body).toEqual(form);
    change("Contents", "copy");
    change("Copy from", "Gate");
    await waitFor(() => expect((screen.getByLabelText("Width") as HTMLInputElement).value).toBe("4"));
    await reviewed();
    expect(posted.at(-1)!.body).toEqual({ ...form, source: { kind: "copy", fromMap: "Gate" } });
  });

  it("GBC: a copy shows its source's border and sends a typed one that equals the neighbour's", async () => {
    const posted = server(gbcOptions);
    vi.mocked(fetch).mockImplementationOnce(() => reply(gbcOptions)).mockImplementationOnce(() => reply({ map: { connections: [] } }))
      .mockImplementationOnce(() => reply({ ...gbcOptions, header: { ...gbcOptions.header, border: 9 } }));
    await open(gbcCreateMap);
    change("Name", "Copy");
    change("Contents", "copy");
    change("Copy from", "Gate");
    await waitFor(() => expect((screen.getByLabelText("Border block") as HTMLInputElement).value).toBe("9"));
    change("Border block", "5");
    await reviewed();
    expect(posted.at(-1)!.body.header).toEqual({ border: 5 });
    change("Border block", "");
    expect(screen.queryByRole("region", { name: "Planned files" })).toBeNull();
  });

  it("keeps the answer of a review clicked the moment a copy's size arrives", async () => {
    server(gbcOptions);
    await open(gbcCreateMap);
    change("Name", "Copy");
    change("Contents", "copy");
    // A MutationObserver runs right after the commit, before React's deferred effects: the click that lost its answer.
    const submit = button("Review files");
    const observer = new MutationObserver(() => { if (!submit.disabled) { observer.disconnect(); submit.click(); } });
    observer.observe(submit, { attributes: true });
    change("Copy from", "Gate");
    await screen.findByText(/data\/maps\.asm/, { selector: "span" });
  });

  it("GBC: a cleared header field blocks the review instead of being silently replaced", async () => {
    server(gbcOptions);
    await open(gbcCreateMap);
    change("Name", "NewTown");
    change("Border block", "");
    expect(button("Review files").disabled).toBe(true);
    screen.getByText("Fill in Border block: it cannot be left empty.");
    change("Border block", "7");
    expect(button("Review files").disabled).toBe(false);
  });

  it.each([
    ["options", "/api/map-create/options"],
    ["plan", "/api/map-create/plan"],
  ])("shows the server's message when the %s request fails", async (name, path) => {
    server(gbaOptions, { plan: [{ error: "tileset is broken" }, 500] });
    if (name === "options") vi.mocked(fetch).mockImplementationOnce(() => reply({ error: "tileset is broken" }, 500));
    if (name === "options") render(<Harness spec={gbaCreateMap} />);
    else { await gbaReady(); fireEvent.click(button("Review files")); }
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(path);
    expect(alert.textContent).toContain("500: tileset is broken");
  });

  it("clears the review on any edit, and refusals block Create", async () => {
    server(gbaOptions, { plan: [{ ...plan, refusals: [{ code: "NAME_TAKEN", message: "name is taken" }] }] });
    await gbaReady();
    await reviewed();
    screen.getByText("name is taken");
    expect(button("Create map").disabled).toBe(true);
    change("Offset", "1");
    expect(screen.queryByText("name is taken")).toBeNull();
    expect(screen.queryByRole("region", { name: "Planned files" })).toBeNull();
  });

  it.each([
    ["DIRTY_MAPS", { code: "DIRTY_MAPS", error: "x", dirtyMaps: ["Town", "Gate"] }, /Save or discard the unsaved edits in Town, Gate/, true],
    ["PLAN_CHANGED", { code: "PLAN_CHANGED", error: "x" }, /review the files again/, false],
    ["REFUSED", { code: "REFUSED", error: "x", refusals: [{ code: "EDGE_OVERLAP", message: "edge is shared" }] }, /edge is shared/, true],
    ["REOPEN_REQUIRED", { code: "REOPEN_REQUIRED", error: "x" }, /Reopen the project/, true],
    ["another error", { error: "project closed" }, /project closed/, true],
  ] as const)("shows the %s commit answer", async (_name, body, text, keepsReview) => {
    server(gbaOptions, { commit: [body, 409] });
    await gbaReady();
    await reviewed();
    fireEvent.click(button("Create map"));
    await screen.findByText(text);
    expect(screen.queryByRole("region", { name: "Planned files" }) !== null).toBe(keepsReview);
    expect(onCreated).not.toHaveBeenCalled();
  });

  it.each(["Review files", "Create map"])("Escape still closes after \"%s\" ends without closing the dialog", async (name) => {
    server(gbaOptions, { commit: [{ error: "project closed" }, 409] });
    await gbaReady();
    if (name === "Create map") await reviewed();
    button(name).focus();
    fireEvent.click(button(name));
    if (name === "Create map") await screen.findByText("project closed");
    else await screen.findByText(/data\/maps\.asm/, { selector: "span" });
    // jsdom leaves focus on a disabled button where a browser drops it to the page, so pin where it went.
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("marks its buttons as using Escape locally, so the world context stays open", async () => {
    server(gbaOptions);
    await open(gbaCreateMap);
    expect(button("Cancel").closest('[data-escape-local="true"]')).toBe(screen.getByRole("dialog"));
  });

  it("reports a success that needs a reopen as a success", async () => {
    server(gbaOptions, { commit: [{ ok: true, files: ["a"], reopenRequired: true, warning: "not reloaded" }] });
    await gbaReady();
    await reviewed();
    fireEvent.click(button("Create map"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ files: ["a"], reopenRequired: true, warning: "not reloaded" }));
  });
});

/** The whole app in World view with Town selected. */
async function openWorld(planAnswer = () => reply(plan)) {
  stubViewport(800, 600);
  let reads = 0;
  const world = {
    placements: { Town: { map: "Town", x: 0, y: 0, width: 10, height: 9, component: 0, mapType: "MAP_TYPE_TOWN", manual: false } },
    components: [{ index: 0, maps: ["Town"], bounds: { x: 0, y: 0, width: 10, height: 9 } }],
    conflicts: [], verticalLinks: [], sidecar: { version: 1, dungeonAutoLayout: true, manualPlacements: {}, view: { x: 0, y: 0, zoom: 1 } },
  };
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (url === "/api/hub") return reply({ current: { family: "gba", root: "/p", name: "p" }, recent: [] });
    if (url === "/api/groups") { reads++; return reply({ groupOrder: ["All"], groups: { All: ["Town"] } }); }
    if (url === "/api/world") return reply(world);
    if (url.startsWith("/api/map-create/options")) return reply(gbaOptions);
    if (url === "/api/map-create/plan") return planAnswer();
    if (url === "/api/map-create/commit") return reply({ ok: true, files: ["data/new.blk"] });
    return reply({}, 404);
  }));
  render(<Root />);
  fireEvent.click(await screen.findByRole("button", { name: "World" }));
  const add = await selectTown();
  return { add, groupReads: () => reads };
}

/** Clicks Town on the world canvas, which enables "Add adjacent map"; a remounted World has no selection. */
async function selectTown() {
  const add = await screen.findByRole("button", { name: "Add adjacent map" }) as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  // The sidecar's view puts the world origin at the canvas corner; retried until the placements have loaded.
  await waitFor(() => {
    fireEvent.click(document.querySelector("canvas.world-canvas__stage")!, { clientX: 5, clientY: 5 });
    expect(add.disabled).toBe(false);
  });
  return add;
}

describe("the app", () => {
  afterEach(restoreViewport);

  it("closes the create panel when the view changes", async () => {
    const { add } = await openWorld();
    fireEvent.click(add);
    await screen.findByLabelText("Name");
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a map next to Town" })).toBeNull());
  });

  it("closes the create panel when the view changes during a review", async () => {
    const { add } = await openWorld(() => new Promise<Response>(() => {}));
    fireEvent.click(add);
    await screen.findByLabelText("Name");
    change("Name", "NewTown");
    change("layout_version", "emerald");
    fireEvent.click(button("Review files"));
    expect(button("Cancel").disabled).toBe(true); // the review is in flight
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a map next to Town" })).toBeNull());
  });

  /** Fills the open panel, starts a review, then leaves World (closing the panel) and comes back. */
  async function abandonReview() {
    await screen.findByLabelText("Name");
    change("Name", "NewTown");
    change("layout_version", "emerald");
    fireEvent.click(button("Review files"));
    expect(button("Cancel").disabled).toBe(true); // the review is in flight
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a map next to Town" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "World" }));
    return selectTown();
  }

  it("opens the panel again after the view change closed it during a review", async () => {
    const { add } = await openWorld(() => new Promise<Response>(() => {}));
    fireEvent.click(add);
    fireEvent.click(await abandonReview());
    await screen.findByRole("dialog", { name: "Add a map next to Town" });
  });

  it("keeps a newer review's lock when an abandoned review settles", async () => {
    const answers: ((r: Response) => void)[] = [];
    const { add } = await openWorld(() => new Promise<Response>((resolve) => { answers.push(resolve); }));
    fireEvent.click(add);
    const again = await abandonReview();
    fireEvent.click(again);
    await screen.findByLabelText("Name");
    change("Name", "NewTown");
    change("layout_version", "emerald");
    change("Offset", "3");
    fireEvent.click(button("Review files"));
    await act(async () => { answers[0]!(await reply(plan)); });
    fireEvent.click(again); // Unlocked, this would start the panel over with offset 0.
    expect((screen.getByLabelText("Offset") as HTMLInputElement).value).toBe("3");
  });

  it("opens from the handle and the button, keeps ghost and offset in step, and reloads after a create", async () => {
    const { add, groupReads } = await openWorld();

    fireEvent.click(await screen.findByRole("button", { name: "Add a map to the east of Town" }));
    await screen.findByLabelText("Name");
    expect((screen.getByLabelText("Side") as HTMLSelectElement).value).toBe("right");
    const ghost = () => screen.getByRole("slider", { name: "New map to the east of Town" });
    fireEvent.keyDown(await screen.findByRole("slider"), { key: "ArrowDown" });
    expect((screen.getByLabelText("Offset") as HTMLInputElement).value).toBe("1");
    change("Offset", "-4");
    expect(ghost().getAttribute("aria-valuenow")).toBe("-4");

    fireEvent.keyDown(screen.getByLabelText("Offset"), { key: "Escape" });
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(add);
    await screen.findByLabelText("Name");
    change("Name", "NewTown");
    change("layout_version", "emerald");
    await reviewed();
    const before = groupReads();
    fireEvent.click(button("Create map"));
    await screen.findByRole("dialog", { name: "Map created" });
    await waitFor(() => expect(groupReads()).toBeGreaterThan(before));
    screen.getByText("data/new.blk");
    fireEvent.click(button("Close"));
    expect(screen.queryByRole("dialog", { name: "Map created" })).toBeNull();
  });
});
