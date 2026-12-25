import type { IncomingMessage } from "node:http";
import { relative, resolve, sep } from "node:path";
import { planFingerprint, writeFilesAtomically, type AtomicEntry, type AtomicIo } from "@pokemap/core/write/atomic";
import { errorMessage } from "@pokemap/core/errorMessage";
import { jsonBody } from "./http.js";

/**
 * Plan 14C task 14C-7: the new-map routes both server families mount.
 *
 *   GET  /api/map-create/options?map=<name>           -> 200 the dialog's choices and defaults (400 no map, 404 unknown)
 *   POST /api/map-create/plan    body: the form          -> 200 { files, warnings, refusals, fingerprint }
 *   POST /api/map-create/commit  body: { form, fingerprint } -> 200 { ok: true, files, reopenRequired?, warning? }
 *
 * 400 a form that is not well formed (the field is named), 409 `REOPEN_REQUIRED` / `DIRTY_MAPS` / `REFUSED` /
 * `PLAN_CHANGED` (nothing written), 503 when the handler was replaced while the body was arriving.
 * The family functions are passed in, so this module depends on neither family.
 */
export interface MapCreatePlan {
  files: AtomicEntry[];
  warnings: string[];
  refusals: { code: string; message: string }[];
}

export interface MapCreateDeps<Form> {
  root: string;
  family: "gba" | "gbc";
  /** Reads only; receives a form that passed the shape check. */
  plan(form: Form): MapCreatePlan;
  /** Reads only; undefined for an unknown map, throws (naming the file) for one that cannot be read. */
  options(map: string): object | undefined;
  dirtyMaps(): string[];
  /** True once the hub has replaced this handler: its sessions are closed, so it must not write. */
  disposed(): boolean;
  /** The hub's reload hook; absent without a hub, and then the reply asks for a reopen. */
  reload?(): void;
  /** Tests only: injects a write failure. */
  io?: AtomicIo;
}

type Obj = Record<string, unknown>;
type Check = (value: unknown, field: string) => string | undefined;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const type = (name: "string" | "number" | "boolean"): Check =>
  (v, field) => (typeof v === name ? undefined : `${field} must be a ${name}`);
const str = type("string");
const num = type("number");
const bool = type("boolean");
const optional = (check: Check): Check => (v, field) => (v === undefined ? undefined : check(v, field));
const object = (shape: Record<string, Check>): Check => (v, field) => {
  if (!isObj(v)) return `${field} must be an object`;
  // An unlisted key is refused: the planner copies any header key the group's maps carry into map.json.
  const extra = Object.keys(v).find((key) => !Object.hasOwn(shape, key));
  if (extra !== undefined) return `${field}.${extra} is not a field of this form`;
  for (const [key, check] of Object.entries(shape)) {
    const error = check(v[key], `${field}.${key}`);
    if (error) return error;
  }
  return undefined;
};

const sourceCheck = (blank: Record<string, Check>): Check => (v, field) => {
  if (!isObj(v)) return `${field} must be an object`;
  if (v.kind === "copy") return object({ kind: str, fromMap: str })(v, field);
  if (v.kind === "blank") return object({ kind: str, width: num, height: num, ...blank })(v, field);
  return `${field}.kind must be "blank" or "copy"`;
};

const connection = optional(object({ neighbour: str, direction: str, offset: num }));

/** The shapes of `NewMapForm` and `NewGbcMapForm` (core); values that are impossible are the planner's refusals. */
const FORMS: Record<"gba" | "gbc", Check> = {
  gba: object({
    name: str,
    mapId: optional(str),
    layoutId: optional(str),
    group: str,
    source: sourceCheck({ fill: optional(object({ metatileId: num, collision: num, elevation: num })), primary: str, secondary: str }),
    layoutVersion: optional(str),
    header: optional(object({
      ...Object.fromEntries(["music", "weather", "map_type", "region_map_section", "battle_scene"].map((k) => [k, optional(str)])),
      ...Object.fromEntries(["requires_flash", "allow_cycling", "allow_escaping", "allow_running", "show_map_name"].map((k) => [k, optional(bool)])),
    })),
    connection,
  }),
  gbc: object({
    name: str,
    mapConst: optional(str),
    group: str,
    source: sourceCheck({ fill: optional(num), tileset: optional(str) }),
    header: optional(object({
      ...Object.fromEntries(["environment", "landmark", "music", "phoneFlag", "palette", "fishGroup"].map((k) => [k, optional(str)])),
      border: optional(num),
    })),
    connection,
  }),
};

/** Myers' shortest edit script over lines, so two insertions far apart stay two small hunks. */
function editScript(a: string[], b: string[]): { op: " " | "-" | "+"; line: string }[] {
  const trace: Map<number, number>[] = [];
  const v = new Map<number, number>([[1, 0]]);
  const down = (m: Map<number, number>, k: number, d: number) => k === -d || (k !== d && m.get(k - 1)! < m.get(k + 1)!);
  search: for (let d = 0; ; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = down(v, k, d) ? v.get(k + 1)! : v.get(k - 1)! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      v.set(k, x);
      if (x >= a.length && x - k >= b.length) break search;
    }
  }
  const out: { op: " " | "-" | "+"; line: string }[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0; d--) {
    const m = trace[d]!;
    const k = x - y;
    const prevK = down(m, k, d) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : m.get(prevK)!;
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) { out.push({ op: " ", line: a[--x]! }); y--; }
    if (d === 0) break;
    if (x === prevX) out.push({ op: "+", line: b[--y]! });
    else out.push({ op: "-", line: a[--x]! });
  }
  return out.reverse();
}

/** The final newline ends the last line; it does not start an empty one. */
const lines = (text: string) => (text === "" ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/));

/** Unified-diff hunks (3 lines of context) of two texts; line endings are not shown. */
export function textDiff(before: string, after: string): string {
  const script = editScript(lines(before), lines(after));
  const keep = new Set<number>();
  script.forEach((s, i) => {
    if (s.op !== " ") for (let j = i - 3; j <= i + 3; j++) keep.add(j);
  });
  const hunks: string[] = [];
  let a = 1;
  let b = 1;
  for (let i = 0; i < script.length; i++) {
    if (keep.has(i)) {
      const body: string[] = [];
      const fromA = a;
      const fromB = b;
      for (; i < script.length && keep.has(i); i++) {
        const { op, line } = script[i]!;
        body.push(op + line);
        if (op !== "+") a++;
        if (op !== "-") b++;
      }
      // An empty range starts at the line before it.
      const range = (from: number, to: number) => `${to > from ? from : from - 1},${to - from}`;
      hunks.push(`@@ -${range(fromA, a)} +${range(fromB, b)} @@`, ...body);
    }
    if (i < script.length) { a++; b++; }
  }
  return hunks.join("\n");
}

export function mapCreateRoutes<Form>(
  deps: MapCreateDeps<Form>,
): (req: IncomingMessage, url: URL, send: (code: number, body: unknown) => unknown) => boolean {
  const relativePath = (path: string) => relative(resolve(deps.root), resolve(path)).split(sep).join("/");

  const describeFile = ({ path, before, after }: AtomicEntry) => ({
    path: relativePath(path),
    status: before === null ? "new" : "modified",
    bytes: after.length,
    ...(before === null || before.includes(0) || after.includes(0)
      ? {}
      : { diff: textDiff(before.toString("utf8"), after.toString("utf8")) }),
  });

  // Set when a write was not followed by a reload: this handler's project no longer lists what is on disk.
  let stale = false;

  const commit = (form: Form, fingerprint: string, send: (code: number, body: unknown) => unknown) => {
    if (stale) {
      return send(409, { error: "REOPEN_REQUIRED: reopen the project before creating another map", code: "REOPEN_REQUIRED" });
    }
    // No `await` from here to the write: a map save cannot land between the dirty check and the bytes.
    const dirtyMaps = deps.dirtyMaps();
    if (dirtyMaps.length > 0) {
      return send(409, {
        error: `DIRTY_MAPS: unsaved edits in ${dirtyMaps.length} map(s): ${dirtyMaps.join(", ")}`,
        code: "DIRTY_MAPS",
        dirtyMaps,
      });
    }
    const { files, refusals } = deps.plan(form);
    if (refusals.length > 0) {
      return send(409, { error: refusals.map((r) => r.message).join(" "), code: "REFUSED", refusals });
    }
    if (planFingerprint(files) !== fingerprint) {
      return send(409, { error: "PLAN_CHANGED: the project changed since this plan was shown; review it again", code: "PLAN_CHANGED" });
    }
    writeFilesAtomically(files, deps.root, deps.io);

    // The files are on disk now, so nothing below may report the create as failed.
    let reloadError: string | undefined;
    try {
      if (deps.reload) deps.reload();
      else reloadError = "this server cannot reload a project";
    } catch (e) {
      console.error(e);
      reloadError = errorMessage(e);
    }
    stale = reloadError !== undefined;
    return send(200, {
      ok: true,
      files: files.map((f) => relativePath(f.path)),
      ...(reloadError === undefined
        ? {}
        : { reopenRequired: true, warning: `The files were written, but the project was not reloaded (${reloadError}). Reopen the project.` }),
    });
  };

  return (req, url, send): boolean => {
    if (url.pathname === "/api/map-create/options" && req.method === "GET") {
      const map = url.searchParams.get("map");
      if (!map) {
        send(400, { error: "the map query is required" });
        return true;
      }
      try {
        const options = deps.options(map);
        if (options === undefined) send(404, { error: `no map named ${map}` });
        else send(200, options);
      } catch (error) {
        send(500, { error: errorMessage(error) });
      }
      return true;
    }
    const route = /^\/api\/map-create\/(plan|commit)$/.exec(url.pathname)?.[1];
    if (route === undefined || req.method !== "POST") return false;

    jsonBody(req, send, isObj, "a JSON object", (body) => {
      if (deps.disposed()) return send(503, { error: "project closed" });
      const form = route === "plan" ? body : body.form;
      const invalid = FORMS[deps.family](form, "form");
      if (invalid) return send(400, { error: invalid });

      if (route === "commit") {
        if (typeof body.fingerprint !== "string") return send(400, { error: "fingerprint must be a string" });
        return commit(form as Form, body.fingerprint, send);
      }
      const { files, warnings, refusals } = deps.plan(form as Form);
      return send(200, { files: files.map(describeFile), warnings, refusals, fingerprint: planFingerprint(files) });
    });
    return true;
  };
}
