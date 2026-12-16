import type { IdKey, Liveness, RegionMapFinding, SectionList, TemplateLoop } from "./types.js";

// The loop head is matched loosely (`for k, v in obj` too) so every endfor pops the loop it closes.
const LINE_FOR = /^\s*##\s*for\s+(.+?)\s+in\s+(\S+)/;
const LINE_ENDFOR = /^\s*##\s*endfor\b/;
const TAG = /\{%-?\s*(?:for\s+([^%]+?)\s+in\s+(\S+?)\s*-?%\}|endfor\s*-?%\})/g;
const READ = /(?<![A-Za-z0-9_.])([A-Za-z_]\w*)\.([A-Za-z_]\w*)/g;
const COMMENT = /\{#.*?#\}/g;
const SIMPLE_VARIABLE = /^[A-Za-z_]\w*$/;

type Event =
  | { pos: number; kind: "for"; variable: string; listKey: string }
  | { pos: number; kind: "endfor" }
  | { pos: number; kind: "read"; variable: string; property: string };

/** Inja `for` loops (`## for` line statements and `{% for %}` tags) with the `VAR.PROP` reads inside each. */
export function parseTemplateLoops(text: string): TemplateLoop[] {
  const loops: TemplateLoop[] = [];
  const open: TemplateLoop[] = [];
  // A loop whose head is not `VAR in LIST` (a key/value loop) is tracked so its endfor balances, but never listed.
  const openLoop = (variable: string, listKey: string, line: number): void => {
    const loop: TemplateLoop = { variable, listKey, line, reads: [] };
    if (SIMPLE_VARIABLE.test(variable)) loops.push(loop);
    open.push(loop);
  };
  text.split(/\r?\n/).forEach((rawLine, i) => {
    const line = i + 1;
    const lineFor = LINE_FOR.exec(rawLine);
    if (lineFor) {
      openLoop(lineFor[1]!, lineFor[2]!, line);
      return;
    }
    if (LINE_ENDFOR.test(rawLine)) { open.pop(); return; }

    const lineText = rawLine.replace(COMMENT, m => " ".repeat(m.length));
    const events: Event[] = [];
    for (const m of lineText.matchAll(TAG)) {
      events.push(m[1] !== undefined
        ? { pos: m.index, kind: "for", variable: m[1], listKey: m[2]! }
        : { pos: m.index, kind: "endfor" });
    }
    for (const m of lineText.matchAll(READ)) events.push({ pos: m.index, kind: "read", variable: m[1]!, property: m[2]! });
    events.sort((a, b) => a.pos - b.pos);

    for (const e of events) {
      if (e.kind === "for") {
        openLoop(e.variable, e.listKey, line);
      } else if (e.kind === "endfor") {
        open.pop();
      } else {
        const owner = open.findLast(l => l.variable === e.variable);
        owner?.reads.push({ property: e.property, line });
      }
    }
  });
  return loops;
}

export interface TemplateKey {
  key: IdKey | null;
  reason: "ok" | "no-loop" | "both" | "neither";
  at: { path: string; line: number } | null;
}

/** Which id key (`map_section` or `id`) the templates read for `listKey`. */
export function templateKeyFor(templates: { path: string; loops: TemplateLoop[] }[], listKey: string): TemplateKey {
  let anyLoop = false;
  const first = new Map<IdKey, { path: string; line: number }>();
  let firstEither: { path: string; line: number } | null = null;
  for (const t of templates) {
    for (const loop of t.loops) {
      if (loop.listKey !== listKey) continue;
      anyLoop = true;
      for (const r of loop.reads) {
        if (r.property !== "map_section" && r.property !== "id") continue;
        const at = { path: t.path, line: r.line };
        firstEither ??= at;
        if (!first.has(r.property)) first.set(r.property, at);
      }
    }
  }
  if (!anyLoop) return { key: null, reason: "no-loop", at: null };
  if (first.size === 0) return { key: null, reason: "neither", at: null };
  if (first.size === 2) return { key: null, reason: "both", at: firstEither };
  return { key: first.keys().next().value!, reason: "ok", at: firstEither };
}

/** Sets the list's templateKey and reports an unknown template key or a template/JSON key mismatch. */
export function applyTemplateKey(
  list: SectionList, tk: TemplateKey, jsonPath: string, liveness: Liveness,
): { list: SectionList; findings: RegionMapFinding[] } {
  const out: SectionList = { ...list, templateKey: tk.key };
  if (tk.key === null) {
    return {
      list: out,
      findings: [{
        severity: "finding", code: "TEMPLATE_KEY_UNKNOWN", path: jsonPath, fix: null,
        message: `The id key the templates read for "${list.jsonKey}" is unknown (${tk.reason}).`,
      }],
    };
  }
  if (list.idKey === null || list.idKey === tk.key) return { list: out, findings: [] };
  const where = tk.at ? `${tk.at.path} line ${tk.at.line}` : "the template";
  return {
    list: out,
    findings: [{
      severity: liveness === "unreferenced" ? "finding" : "defect",
      code: "KEY_TEMPLATE_MISMATCH",
      path: jsonPath,
      message: `The entries of "${list.jsonKey}" use the id key "${list.idKey}" but the template reads "${tk.key}".`,
      fix: `In ${where}, read .${list.idKey} instead of .${tk.key} (or rename "${list.idKey}" to "${tk.key}" in every entry of "${list.jsonKey}").`,
    }],
  };
}
